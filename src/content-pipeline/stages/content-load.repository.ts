import { and, eq, inArray, max, notInArray, sql } from 'drizzle-orm';
import { CONTENT_STATUS, DEFAULT_ACCENT, LEARNING_LANGUAGE, MEANING_ORIGIN } from '../../common/constants/domain';
import { newId } from '../../common/ids';
import { Executor, Tx } from '../../db/db';
import {
  activeMeaningPublications, collectionLocalizations, collections, exampleLocalizations, meaningExamples, meaningLocalizations,
  meaningPublications, meanings, pronunciations, topicLocalizations, topicMeanings, topics, wordMisspellings, words, wordTypes,
} from '../../db/schema';
import { MeaningSnapshot } from '../../modules/practice-resolver/task.types';
import { chunk } from '../jsonl';
import { LoadPlan } from './load-plan';

// Keeps every statement below Postgres' 65535 bind-parameter limit; one statement per chunk, not per row.
const ROWS_PER_STATEMENT = 1000;
async function inChunks<T>(rows: T[], write: (part: T[]) => Promise<unknown>) {
  for (const part of chunk(rows, ROWS_PER_STATEMENT)) await write(part);
}

const lemmaKey = sql`lower(btrim(${words.lemma}))`;

/** Upserts the plan's catalog and word tree. Ids come from the build files, so a re-run updates rows in place. */
export async function writeContent(tx: Tx, plan: LoadPlan, editorialState: string) {
  const [collection] = await tx
    .insert(collections)
    .values({ slug: plan.collection.slug, title: plan.collection.title, color: plan.collection.color, status: CONTENT_STATUS.PUBLISHED })
    .onConflictDoUpdate({ target: collections.slug, set: { title: plan.collection.title, color: plan.collection.color, status: CONTENT_STATUS.PUBLISHED } })
    .returning({ id: collections.id });
  const topicRows = await tx
    .insert(topics)
    // An empty topic stays hidden until a later run fills it.
    .values(plan.topics.map((t) => ({
      collectionId: collection.id, slug: t.slug, title: t.title, iosIcon: t.iosIcon, status: t.meaningIds.length > 0 ? CONTENT_STATUS.PUBLISHED : CONTENT_STATUS.DRAFT,
    })))
    .onConflictDoUpdate({ target: [topics.collectionId, topics.slug], set: { title: sql`excluded.title`, iosIcon: sql`excluded.ios_icon`, status: sql`excluded.status` } })
    .returning({ id: topics.id, slug: topics.slug });
  const topicId = new Map(topicRows.map((t) => [t.slug, t.id]));

  const catalog = plan.catalogLocalizations;
  if (catalog.length > 0) {
    await tx
      .insert(collectionLocalizations)
      .values(catalog.map((c) => ({ collectionId: collection.id, locale: c.locale, ...c.collection })))
      .onConflictDoUpdate({ target: [collectionLocalizations.collectionId, collectionLocalizations.locale], set: { title: sql`excluded.title`, description: sql`excluded.description` } });
    const topicLocales = catalog.flatMap((c) => plan.topics.flatMap((t) => (c.topics[t.slug] ? [{ topicId: topicId.get(t.slug)!, locale: c.locale, ...c.topics[t.slug] }] : [])));
    await inChunks(topicLocales, (part) => tx
      .insert(topicLocalizations)
      .values(part)
      .onConflictDoUpdate({ target: [topicLocalizations.topicId, topicLocalizations.locale], set: { title: sql`excluded.title`, description: sql`excluded.description` } }));
  }

  // Attach to an existing word (a seed or a learner's custom word) before creating one; unkeyed words win.
  const lemmas = [...new Set(plan.meanings.map((m) => m.lemma))];
  const existing = await tx
    .select({ id: words.id, lemma: lemmaKey, written: words.lemma })
    .from(words)
    .where(and(eq(words.language, LEARNING_LANGUAGE), inArray(lemmaKey, lemmas)))
    .orderBy(sql`${words.homographKey} NULLS LAST`);
  const wordId = new Map<string, string>();
  const writtenAs = new Map<string, string>();
  for (const w of existing.toReversed()) { wordId.set(w.lemma as string, w.id); writtenAs.set(w.id, w.written); }
  const newWords = lemmas.filter((l) => !wordId.has(l)).map((lemma) => ({ id: newId(), language: LEARNING_LANGUAGE, lemma }));
  await inChunks(newWords, (part) => tx.insert(words).values(part));
  for (const w of newWords) wordId.set(w.lemma, w.id);

  // Syllables and misspellings spell the lemma, so a word stored in other case ("Bank") gets none.
  const forms = plan.wordForms.flatMap((f) => {
    const id = wordId.get(f.lemma);
    return id && (writtenAs.get(id) ?? f.lemma) === f.lemma ? [{ ...f, wordId: id }] : [];
  });
  if (forms.length > 0) {
    await tx.execute(sql`
      UPDATE words w SET syllables = f.syllables
      FROM jsonb_to_recordset(${JSON.stringify(forms.map((f) => ({ id: f.wordId, syllables: f.syllables })))}::jsonb) AS f(id uuid, syllables jsonb)
      WHERE w.id = f.id`);
    const misspellings = forms.flatMap((f) => f.misspellings.map((m) => ({
      id: m.id, wordId: f.wordId, shown: m.shown, wrongIndex: m.wrongIndex, correctFix: m.correctFix, decoys: m.decoys,
    })));
    // Ids stay across reloads (docs/daily-challenge.md §2); a mistake the build dropped goes.
    await tx.delete(wordMisspellings).where(and(
      inArray(wordMisspellings.wordId, forms.map((f) => f.wordId)),
      misspellings.length > 0 ? notInArray(wordMisspellings.id, misspellings.map((m) => m.id)) : undefined,
    ));
    await inChunks(misspellings, (part) => tx
      .insert(wordMisspellings)
      .values(part)
      .onConflictDoUpdate({ target: wordMisspellings.id, set: { shown: sql`excluded.shown`, wrongIndex: sql`excluded.wrong_index`, correctFix: sql`excluded.correct_fix`, decoys: sql`excluded.decoys` } }));
  }

  const typePairs = [...new Map(plan.meanings.map((m) => [`${m.lemma}|${m.pos}`, { wordId: wordId.get(m.lemma)!, partOfSpeech: m.pos }])).values()];
  const typeRows: { id: string; wordId: string; partOfSpeech: string }[] = [];
  await inChunks(typePairs, async (part) => typeRows.push(...await tx
    .insert(wordTypes)
    .values(part.map((p) => ({ id: newId(), ...p })))
    .onConflictDoUpdate({ target: [wordTypes.wordId, wordTypes.partOfSpeech], set: { partOfSpeech: sql`excluded.part_of_speech` } })
    .returning({ id: wordTypes.id, wordId: wordTypes.wordId, partOfSpeech: wordTypes.partOfSpeech })));
  const typeId = new Map(typeRows.map((t) => [`${t.wordId}|${t.partOfSpeech}`, t.id]));

  await inChunks(plan.meanings, (part) => tx
    .insert(meanings)
    .values(part.map((m) => ({
      id: m.meaningId, typeId: typeId.get(`${wordId.get(m.lemma)}|${m.pos}`)!, cefrLevel: m.cefrLevel, coreDefinition: m.coreDefinition,
      senseTier: m.senseTier, origin: MEANING_ORIGIN.CURATED,
    })))
    .onConflictDoUpdate({ target: meanings.id, set: { cefrLevel: sql`excluded.cefr_level`, coreDefinition: sql`excluded.core_definition`, senseTier: sql`excluded.sense_tier` } }));

  // Audio is set elsewhere; the IPA and its stress come from the pipeline.
  await inChunks(plan.meanings, (part) => tx
    .insert(pronunciations)
    .values(part.map((m) => ({ id: newId(), meaningId: m.meaningId, accentLocale: DEFAULT_ACCENT, ipa: m.ipaUs, stressedIndex: m.stressedIndex })))
    .onConflictDoUpdate({ target: [pronunciations.meaningId, pronunciations.accentLocale], set: { ipa: sql`excluded.ipa`, stressedIndex: sql`excluded.stressed_index` } }));

  const examples = plan.meanings.flatMap((m) => m.examples.map((e) => ({ id: e.exampleId, meaningId: m.meaningId, sourceText: e.text, targetLocator: { start: e.start, end: e.end } })));
  await inChunks(examples, (part) => tx
    .insert(meaningExamples)
    .values(part)
    .onConflictDoUpdate({ target: meaningExamples.id, set: { sourceText: sql`excluded.source_text`, targetLocator: sql`excluded.target_locator` } }));

  const localizations = plan.meanings.flatMap((m) => m.localizations.map((l) => ({ m, l })));
  await inChunks(localizations, (part) => tx
    .insert(meaningLocalizations)
    .values(part.map(({ m, l }) => ({
      meaningId: m.meaningId, locale: l.locale, meaningText: l.meaningText, definitionText: l.definitionText,
      editorialState: editorialState as never, origin: MEANING_ORIGIN.CURATED,
    })))
    .onConflictDoUpdate({
      target: [meaningLocalizations.meaningId, meaningLocalizations.locale],
      set: { meaningText: sql`excluded.meaning_text`, definitionText: sql`excluded.definition_text`, editorialState: sql`excluded.editorial_state`, updatedAt: sql`now()` },
    }));
  const exampleTranslations = localizations.flatMap(({ m, l }) => m.examples.map((e, i) => ({ exampleId: e.exampleId, locale: l.locale, translationText: l.exampleTranslations[i] })));
  await inChunks(exampleTranslations, (part) => tx
    .insert(exampleLocalizations)
    .values(part)
    .onConflictDoUpdate({ target: [exampleLocalizations.exampleId, exampleLocalizations.locale], set: { translationText: sql`excluded.translation_text` } }));

  // Ranks are rewritten as a whole: curated_rank is unique per topic.
  const links = plan.topics.flatMap((t) => t.meaningIds.map((meaningId, i) => ({ topicId: topicId.get(t.slug)!, meaningId, curatedRank: i + 1 })));
  await tx.delete(topicMeanings).where(inArray(topicMeanings.topicId, [...topicId.values()]));
  await inChunks(links, (part) => tx.insert(topicMeanings).values(part));

  return { collectionId: collection.id, words: newWords.length };
}

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    : v));

/** Adds a revision only where the snapshot changed, so re-running the load leaves published content alone. */
export async function publishSnapshots(tx: Executor, locale: string, snapshots: MeaningSnapshot[], now: Date) {
  if (snapshots.length === 0) return 0;
  const ids = snapshots.map((s) => s.meaningId);
  const active = await tx
    .select({ meaningId: activeMeaningPublications.meaningId, snapshot: meaningPublications.snapshot, recalledAt: activeMeaningPublications.recalledAt })
    .from(activeMeaningPublications)
    .innerJoin(meaningPublications, eq(meaningPublications.id, activeMeaningPublications.publicationId))
    .where(and(eq(activeMeaningPublications.locale, locale), inArray(activeMeaningPublications.meaningId, ids)));
  const current = new Map(active.map((a) => [a.meaningId, a.recalledAt ? null : canonical(a.snapshot)]));
  const changed = snapshots.filter((s) => current.get(s.meaningId) !== canonical(s));
  if (changed.length === 0) return 0;

  const revisions = await tx
    .select({ meaningId: meaningPublications.meaningId, revision: max(meaningPublications.revision) })
    .from(meaningPublications)
    .where(and(eq(meaningPublications.locale, locale), inArray(meaningPublications.meaningId, changed.map((s) => s.meaningId))))
    .groupBy(meaningPublications.meaningId);
  const lastRevision = new Map(revisions.map((r) => [r.meaningId, r.revision ?? 0]));
  const rows = changed.map((snapshot) => ({
    id: newId(), meaningId: snapshot.meaningId, locale, revision: (lastRevision.get(snapshot.meaningId) ?? 0) + 1, snapshot, approvedAt: now, publishedAt: now,
  }));
  await inChunks(rows, (part) => tx.insert(meaningPublications).values(part));
  await inChunks(rows, (part) => tx
    .insert(activeMeaningPublications)
    .values(part.map((r) => ({ meaningId: r.meaningId, locale, publicationId: r.id })))
    .onConflictDoUpdate({
      target: [activeMeaningPublications.meaningId, activeMeaningPublications.locale],
      set: { publicationId: sql`excluded.publication_id`, recalledAt: null },
    }));
  return rows.length;
}


/**
 * Deletes curated shared Meanings that no topic lists, with their content tree and any Word or type left empty.
 * Skips a Meaning anything else still points at: progress, an override, a practice item, a challenge or a draft.
 * One statement: NO ACTION foreign keys are checked when it ends, after children and parents are both gone.
 */
export async function pruneUnlinked(tx: Executor) {
  const { rows: [result] } = await tx.execute<{ meanings: number; words: number }>(sql`
    WITH stale AS (
      SELECT m.id, m.type_id FROM meanings m
      WHERE m.origin = ${MEANING_ORIGIN.CURATED} AND m.owner_user_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM topic_meanings x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM user_meaning_progress x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM user_meaning_overrides x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM memory_observations x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM practice_item_targets x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM challenge_chapter_meanings x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM checkpoint_challenge_meanings x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM lexical_drafts x WHERE x.meaning_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM user_speaking_progress x JOIN pronunciations p ON p.id = x.pronunciation_id WHERE p.meaning_id = m.id)
    ),
    active AS (DELETE FROM active_meaning_publications WHERE meaning_id IN (SELECT id FROM stale)),
    published AS (DELETE FROM meaning_publications WHERE meaning_id IN (SELECT id FROM stale)),
    example_texts AS (DELETE FROM example_localizations WHERE example_id IN (SELECT e.id FROM meaning_examples e JOIN stale s ON s.id = e.meaning_id)),
    examples AS (DELETE FROM meaning_examples WHERE meaning_id IN (SELECT id FROM stale)),
    texts AS (DELETE FROM meaning_localizations WHERE meaning_id IN (SELECT id FROM stale)),
    sounds AS (DELETE FROM pronunciations WHERE meaning_id IN (SELECT id FROM stale)),
    gone AS (DELETE FROM meanings WHERE id IN (SELECT id FROM stale) RETURNING id),
    -- Every statement sees the same snapshot, so "empty" has to leave out what this statement deletes.
    types AS (
      DELETE FROM word_types t WHERE t.id IN (SELECT type_id FROM stale)
        AND NOT EXISTS (SELECT 1 FROM meanings m WHERE m.type_id = t.id AND m.id NOT IN (SELECT id FROM stale))
      RETURNING t.id, t.word_id
    ),
    lemmas AS (
      DELETE FROM words w WHERE w.id IN (SELECT word_id FROM types)
        AND NOT EXISTS (SELECT 1 FROM word_types t WHERE t.word_id = w.id AND t.id NOT IN (SELECT id FROM types))
      RETURNING w.id
    )
    SELECT (SELECT count(*) FROM gone)::int AS meanings, (SELECT count(*) FROM lemmas)::int AS words
  `);
  return result;
}
