import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { APP_LOCALES, LEARNING_LANGUAGE, ORGANIZED_BY } from '../src/common/constants/domain';
import { newId } from '../src/common/ids';
import { activeMeaningPublications, appUsers, collections, meaningExamples, meaningPublications, meanings, pronunciations, topicMeanings, userMeaningOverrides, wordMisspellings, words, wordTypes } from '../src/db/schema';
import { EntryReview, GeneratedEntry, RankedLemma, TranslatedMeaning, TranslationReview, WordForm, WordFormReview } from '../src/content-pipeline/build.types';
import { CollectionSpec } from '../src/content-pipeline/collections/collection.types';
import { JsonlStore } from '../src/content-pipeline/jsonl';
import { Lexicon, LexiconEntry } from '../src/content-pipeline/lexicon/lexicon.types';
import { toGeneratedEntry } from '../src/content-pipeline/stages/generate';
import { loadPlan } from '../src/content-pipeline/stages/load';
import { buildLoadPlan, withParts } from '../src/content-pipeline/stages/load-plan';
import { entryHash } from '../src/content-pipeline/stages/review';
import { meaningSourceHash, TARGET_LOCALES } from '../src/content-pipeline/stages/translate';
import { translationHash } from '../src/content-pipeline/stages/translation-review';
import { wordFormHash } from '../src/content-pipeline/stages/word-forms';
import { AdminWordsRepository } from '../src/modules/admin/repositories/admin-words.repository';
import { PublicationRepository } from '../src/modules/admin/repositories/publication.repository';
import { CAPS, createHarness, Harness } from './support/app';

const spec: CollectionSpec = {
  slug: 'pipeline-test', title: 'Pipeline Test', description: 'Test collection.', color: '#123456', promptVersion: 1,
  select: () => true, rank: (e) => e.ngslRank, maxLevel: 'B2', maxMeanings: () => 3, examplesPerMeaning: 1,
  topics: [{ slug: 'money', title: 'Money', description: 'Money words.', iosIcon: 'banknote', covers: 'money' }],
};

const entry = (lemma: string, rank: number): LexiconEntry => ({
  key: `${lemma}|noun`, lemma, pos: 'noun', cefr: 'A1', cefrSource: 'cefrj', ngslRank: rank, bslRank: null, nawlRank: null,
  forms: [lemma, `${lemma}s`], senses: [{ key: `${lemma}%1:14:00::`, gloss: 'a thing', lexname: 'noun.possession', homograph: null, pronunciations: [], count: 3 }],
  ipaUs: [`/${lemma}/`], ipaUk: [], confusables: { homophones: [], spelling: [] },
});

const LEMMAS = ['bank', 'cash', 'coin', 'price'];
const lexicon: Lexicon = {
  builtAt: '', entries: LEMMAS.map((l, i) => entry(l, i + 1)), ngslWithoutLevel: [],
  levelOfForm: Object.fromEntries(['i', 'have', 'a', 'the', 'is', 'in', 'my', 'on', ...LEMMAS].map((w) => [w, 'A1'])),
};

function generated(): GeneratedEntry[] {
  return lexicon.entries.map((e) => toGeneratedEntry(spec, lexicon, e, {
    key: e.key, skip: null,
    meanings: [{ senses: [1], cefrLevel: 'A1', gloss: e.lemma, definition: 'A thing used for money.', ipa: 1, topic: 'money', examples: [{ text: `I have a ${e.lemma} in my bag.`, target: e.lemma }] }],
  }, undefined, 'test-model'));
}

const LOCALES = [...APP_LOCALES];
// Every test lemma has one meaning, which needs no rank.
const noRanks = new JsonlStore<RankedLemma>('/dev/null');

/** A clean review for every entry, as the reviewer would store it. */
function approved(entries: GeneratedEntry[]) {
  const store = new JsonlStore<EntryReview>('/dev/null');
  for (const e of entries) store.rows.set(e.key, { key: e.key, sourceHash: entryHash(e), problems: [], model: 'test-model' });
  return store;
}
/** A clean translation review for every stored translation. */
function reviewedTranslations(translations: Map<string, JsonlStore<TranslatedMeaning>>) {
  return new Map([...translations].map(([locale, store]) => {
    const reviews = new JsonlStore<TranslationReview>('/dev/null');
    for (const t of store.rows.values()) reviews.rows.set(t.meaningId, { key: t.meaningId, sourceHash: translationHash(t), problems: [], model: 'test-model' });
    return [locale, reviews];
  }));
}

const wordForms = { forms: new JsonlStore<WordForm>('/dev/null'), reviews: new JsonlStore<WordFormReview>('/dev/null') };
beforeEach(() => { wordForms.forms.rows.clear(); wordForms.reviews.rows.clear(); });

/** Builds a plan whose translations all passed review. */
const planOf = (entries: GeneratedEntry[], translations: Map<string, JsonlStore<TranslatedMeaning>>, reviews: JsonlStore<EntryReview>) =>
  buildLoadPlan(spec, lexicon, entries, LOCALES, translations, noRanks, reviews, reviewedTranslations(translations), wordForms);

const everyLocale = (n: number) => Object.fromEntries(LOCALES.map((l) => [l, n]));

/** Stub translations for every target locale; `skip` leaves a lemma without `missingLocale`. */
function translated(entries: GeneratedEntry[], options: { skip?: string[]; missingLocale?: string; prefix?: string } = {}) {
  return new Map(TARGET_LOCALES.map((locale) => {
    const store = new JsonlStore<TranslatedMeaning>('/dev/null');
    for (const [i, e] of entries.entries()) {
      if (options.skip?.includes(e.lemma) && locale === options.missingLocale) continue;
      const m = e.meanings[0];
      store.rows.set(m.meaningId, {
        key: m.meaningId, meaningId: m.meaningId, sourceHash: meaningSourceHash(e, m),
        meaningText: `${options.prefix ?? 'sense'} ${i + 1} ${locale}`, definitionText: 'A stub definition.', exampleTranslations: ['A stub example.'], model: 'test-model',
      });
    }
    return [locale, store];
  }));
}

describe('content pipeline load', () => {
  let h: Harness;
  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => { await h.reset(); });

  it('loads, publishes, re-runs without new revisions, and revises only changed snapshots', async () => {
    // A learner's custom word got there first: the load attaches to it.
    const [custom] = await h.db.insert(words).values({ language: LEARNING_LANGUAGE, lemma: 'Bank' }).returning({ id: words.id });
    const entries = generated();
    const plan = planOf(entries, translated(entries), approved(entries));
    expect(plan.report).toMatchObject({ meanings: 4, ruleFailures: 0, missingRequiredLocale: 0 });

    const first = await loadPlan(h.db, plan, true);
    expect(first).toMatchObject({ words: 3, published: everyLocale(4), rejected: [] });
    expect(await h.count(words, sql`lower(btrim(${words.lemma})) = 'bank'`)).toBe(1);
    expect(await h.count(wordTypes, eq(wordTypes.wordId, custom.id))).toBe(1);
    expect(await h.count(topicMeanings)).toBe(4);
    // A lemma with a single meaning needs no rank: that meaning is its core sense.
    expect(await h.count(meanings, eq(meanings.senseTier, 'core'))).toBe(4);
    expect(await h.first(pronunciations, eq(pronunciations.meaningId, entries[0].meanings[0].meaningId))).toMatchObject({ ipa: '/bank/' });

    expect(await loadPlan(h.db, plan, true)).toMatchObject({ words: 0, published: everyLocale(0) });
    expect(await h.count(meanings)).toBe(4);

    // New translated text: one revision per meaning in each translated locale; English is unchanged.
    const third = await loadPlan(h.db, planOf(entries, translated(entries, { prefix: 'word' }), approved(entries)), true);
    expect(third.published).toEqual({ ...everyLocale(4), 'en-US': 0 });
    expect(await h.count(meaningPublications)).toBe(4 * LOCALES.length + 4 * TARGET_LOCALES.length);
    expect(await h.count(activeMeaningPublications)).toBe(4 * LOCALES.length);
  });

  it('keeps a meaning\'s examples in the order they were written, whatever order the rows are stored in', async () => {
    const entries = generated();
    const plan = planOf(entries, translated(entries), approved(entries));
    const [bank] = plan.meanings;
    const second = { exampleId: newId(), text: 'The bank is in my town.', start: 4, end: 8 };
    bank.examples = [bank.examples[0], second];
    for (const l of bank.localizations) l.exampleTranslations = ['One.', 'Two.'];
    await loadPlan(h.db, plan, true);

    // An update moves the first example's row behind the second.
    await h.db.update(meaningExamples).set({ meaningId: bank.meaningId }).where(eq(meaningExamples.id, bank.examples[0].exampleId));
    const snapshot = await new PublicationRepository(h.db).findMeaningForSnapshot(bank.meaningId, 'vi-VN');
    expect(snapshot!.examples.map((e) => e.sourceText)).toEqual(bank.examples.map((e) => e.text));
    const { id: wordId } = (await h.first(words, eq(words.lemma, 'bank')))!;
    const detail = await new AdminWordsRepository(h.db).findWordTree(wordId);
    expect(detail!.types[0].meanings[0].examples.map((e) => e.sourceText)).toEqual(bank.examples.map((e) => e.text));
  });

  it('writes syllables and misspellings to words and each meaning\'s stress to its pronunciation, keeping misspelling ids', async () => {
    await h.db.insert(words).values({ language: LEARNING_LANGUAGE, lemma: 'Cash' });
    const entries = generated();
    const base = planOf(entries, translated(entries), approved(entries));
    const bankMeaning = entries[0].meanings[0].meaningId;
    const plan = { ...base, meanings: base.meanings.map((m) => (m.meaningId === bankMeaning ? { ...m, stressedIndex: 1 } : m)) };
    const mistake = (id: string, shown: string, wrongIndex: number) => ({ id, shown, wrongIndex, correctFix: '', decoys: ['x', 'y'] });
    const [kept, dropped] = [newId(), newId()];
    const withForms = (bankMistakes: ReturnType<typeof mistake>[]) => ({
      ...plan,
      wordForms: [
        { lemma: 'bank', syllables: ['ba', 'nk'], misspellings: bankMistakes },
        { lemma: 'cash', syllables: ['cash'], misspellings: [mistake(newId(), 'cassh', 3)] },
        { lemma: 'coin', syllables: ['coin'], misspellings: [] },
      ],
    });
    await loadPlan(h.db, withForms([mistake(kept, 'bannk', 3), mistake(dropped, 'banck', 3)]), false);
    const rows = await h.db.select({ lemma: words.lemma, syllables: words.syllables }).from(words).orderBy(sql`lower(${words.lemma})`);
    expect(rows).toEqual([
      { lemma: 'bank', syllables: ['ba', 'nk'] },
      { lemma: 'Cash', syllables: null },
      { lemma: 'coin', syllables: ['coin'] },
      { lemma: 'price', syllables: null },
    ]);
    expect(await h.first(pronunciations, eq(pronunciations.meaningId, bankMeaning))).toMatchObject({ ipa: '/bank/', stressedIndex: 1 });
    expect(await h.count(pronunciations, sql`${pronunciations.stressedIndex} IS NOT NULL`)).toBe(1);
    expect((await h.db.select({ id: wordMisspellings.id }).from(wordMisspellings)).map((m) => m.id).sort()).toEqual([kept, dropped].sort());

    await loadPlan(h.db, withForms([{ ...mistake(kept, 'bannk', 3), decoys: ['m', 'p'] }]), false);
    expect(await h.db.select({ id: wordMisspellings.id, decoys: wordMisspellings.decoys }).from(wordMisspellings)).toEqual([{ id: kept, decoys: ['m', 'p'] }]);
  });

  it('takes each meaning\'s stress from its own IPA and reports IPAs that do not fit the syllables', () => {
    const entries = generated();
    const translations = translated(entries);
    for (const [lemma, syllables] of [['bank', ['bank']], ['coin', ['co', 'in']]] as const) {
      const form = { key: lemma, syllables: [...syllables], misspellings: [], model: 'test-model' };
      wordForms.forms.rows.set(lemma, form);
      wordForms.reviews.rows.set(lemma, { key: lemma, sourceHash: wordFormHash(form), problems: [], model: 'test-model' });
    }
    const plan = planOf(entries, translations, approved(entries));
    expect(plan.meanings.map((m) => m.stressedIndex)).toEqual([null, null, null, null]);
    expect(plan.report.wordForms).toMatchObject({ loaded: 2, withStress: 0, stressMismatch: ['coin /coin/ co·in'] });
  });

  it('prunes meanings no topic lists, with their words, but keeps one a learner edited', async () => {
    const entries = generated();
    await loadPlan(h.db, planOf(entries, translated(entries), approved(entries)), true);
    const id = (lemma: string) => entries.find((e) => e.lemma === lemma)!.meanings[0].meaningId;
    const auth = await h.token('learner');
    await h.http().get('/v1/me').set('Authorization', `Bearer ${auth}`).expect(200);
    const [{ id: userId }] = await h.db.select({ id: appUsers.id }).from(appUsers);
    await h.db.insert(userMeaningOverrides).values({ userId, meaningId: id('price'), locale: 'vi-VN', content: { meaningText: 'của tôi' } });

    // "coin" and "price" fail a rule now, so the next load leaves them out of every topic.
    for (const lemma of ['coin', 'price']) entries.find((e) => e.lemma === lemma)!.issues[id(lemma)] = ['example 1: target not found'];
    const result = await loadPlan(h.db, planOf(entries, translated(entries), approved(entries)), true, { prune: true });
    expect(result.pruned).toEqual({ meanings: 1, words: 1 });
    expect(await h.count(meanings, eq(meanings.id, id('coin')))).toBe(0);
    expect(await h.count(meaningExamples, eq(meaningExamples.meaningId, id('coin')))).toBe(0);
    expect(await h.count(words, sql`lower(${words.lemma}) = 'coin'`)).toBe(0);
    expect(await h.count(meanings, eq(meanings.id, id('price')))).toBe(1);
    expect(await h.count(meanings)).toBe(3);
  });

  it('leaves out meanings with rule failures or missing any app locale', async () => {
    const entries = generated();
    entries[0].issues[entries[0].meanings[0].meaningId] = ['example 1: target not found'];
    const plan = planOf(entries, translated(entries, { skip: ['cash'], missingLocale: 'ja-JP' }), approved(entries));
    expect(plan.report).toMatchObject({ meanings: 2, ruleFailures: 1, missingRequiredLocale: 1 });
    expect(plan.topics[0].meaningIds).toHaveLength(2);

    // The reviewer rejected "coin"; "price" changed after its review, so that verdict no longer counts.
    const reviews = approved(entries);
    reviews.rows.get('coin|noun')!.problems.push({ key: 'coin|noun', gloss: 'coin', kind: 'merged', note: 'split' });
    reviews.rows.get('price|noun')!.sourceHash = 'stale';
    const reviewed = planOf(entries, translated(entries), reviews);
    expect(reviewed.report).toMatchObject({ meanings: 1, ruleFailures: 1, rejectedByReview: 1, unreviewed: 1 });
  });

  it('leaves out meanings whose translation is unreviewed, stale-reviewed or rejected in any locale', async () => {
    const entries = generated();
    const translations = translated(entries);
    const reviews = reviewedTranslations(translations);
    const id = (lemma: string) => entries.find((e) => e.lemma === lemma)!.meanings[0].meaningId;
    reviews.get('ja-JP')!.rows.get(id('bank'))!.problems.push({ kind: 'unnatural', note: 'use a common word' });
    reviews.get('ko-KR')!.rows.delete(id('cash'));
    // Text edited after its review: the old verdict no longer counts.
    translations.get('th-TH')!.rows.get(id('coin'))!.meaningText = 'edited';
    const plan = buildLoadPlan(spec, lexicon, entries, LOCALES, translations, noRanks, approved(entries), reviews, wordForms);
    expect(plan.report).toMatchObject({ meanings: 1, missingRequiredLocale: 3 });
    expect(plan.report.translationRejected).toMatchObject({ 'ja-JP': 1, 'en-US': 0 });
    expect(plan.report.translationUnreviewed).toMatchObject({ 'ko-KR': 1, 'th-TH': 1 });
    expect(plan.meanings.map((m) => m.lemma)).toEqual(['price']);
  });

  it('leaves out a meaning whose approved translation quotes the English headword', () => {
    const entries = generated();
    const translations = translated(entries);
    const coin = entries.find((e) => e.lemma === 'coin')!.meanings[0].meaningId;
    translations.get('vi-VN')!.rows.get(coin)!.meaningText = 'đồng xu (coins)';
    const plan = buildLoadPlan(spec, lexicon, entries, LOCALES, translations, noRanks, approved(entries), reviewedTranslations(translations), wordForms);
    expect(plan.report.translationRejected).toMatchObject({ 'vi-VN': 1 });
    expect(plan.meanings.map((m) => m.lemma)).not.toContain('coin');
  });

  it('lists another collection\'s meanings in its topics without writing them again', async () => {
    const entries = generated();
    const source = planOf(entries, translated(entries), approved(entries));
    await loadPlan(h.db, source, true);
    const other: CollectionSpec = { ...spec, slug: 'pipeline-reuse', priority: (e) => (e.lemma === 'price' ? 0 : 1) };
    const reused = source.meanings.filter((m) => ['bank', 'price'].includes(m.lemma));
    const plan = buildLoadPlan(other, lexicon, [], LOCALES, new Map(), noRanks, approved([]), new Map(), wordForms, { meanings: reused, missing: 1 });
    expect(plan.report).toMatchObject({ meanings: 0, reused: 2, reuseMissing: 1 });

    expect(await loadPlan(h.db, plan, true)).toMatchObject({ words: 0, published: {} });
    expect(await h.count(meanings)).toBe(4);
    expect(await h.count(topicMeanings)).toBe(6);
    // Priority beats the word-list rank: "price" is last in the source collection.
    expect(plan.topics[0].meaningIds).toEqual(['price', 'bank'].map((lemma) => entries.find((e) => e.lemma === lemma)!.meanings[0].meaningId));
  });

  it('loads a part into the main collection after its own meanings', async () => {
    const entries = generated();
    const [own, rest] = [entries.slice(0, 2), entries.slice(2)];
    const plan = (part: CollectionSpec, es: GeneratedEntry[]) => {
      const translations = translated(es);
      return buildLoadPlan(part, lexicon, es, LOCALES, translations, noRanks, approved(es), reviewedTranslations(translations), wordForms);
    };
    const main = { ...spec, organizedBy: ORGANIZED_BY.LEVEL };
    const merged = withParts(plan(main, own), [{ slug: 'pipeline-part', plan: plan({ ...spec, slug: 'pipeline-part', partOf: spec.slug }, rest) }]);
    expect(merged.report.parts?.['pipeline-part']).toMatchObject({ meanings: 2 });

    await loadPlan(h.db, merged, true);
    expect(await h.db.select({ slug: collections.slug, organizedBy: collections.organizedBy }).from(collections)).toEqual([{ slug: spec.slug, organizedBy: ORGANIZED_BY.LEVEL }]);
    expect(merged.topics[0].meaningIds).toEqual([...own, ...rest].map((e) => e.meanings[0].meaningId));
    expect(await h.count(topicMeanings)).toBe(4);
  });

  it('serves loaded content to a learner', async () => {
    const entries = generated();
    await loadPlan(h.db, planOf(entries, translated(entries), approved(entries)), true);
    const auth = await h.token('learner');
    const api = (method: 'get' | 'post' | 'put', path: string) => h.http()[method](path).set('Authorization', `Bearer ${auth}`);
    const { collections } = (await api('get', '/v1/catalog/collections').expect(200)).body;
    const collection = collections.find((c: { slug: string }) => c.slug === spec.slug);
    expect(collection).toBeDefined();
    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'A1' }).expect(200);
    await api('put', '/v1/me/scope').send({ collectionId: collection.id, topicIds: [collection.topics[0].id] }).expect(200);
    const plan = (await api('post', '/v1/sessions/plan').send({ mode: 'daily', capabilities: CAPS }).expect(200)).body;
    expect(plan.steps.length).toBeGreaterThan(0);
  });
});
