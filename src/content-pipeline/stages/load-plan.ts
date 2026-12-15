import { APP_LOCALES, CEFR_LEVELS, CefrLevel, ORGANIZED_BY, OrganizedBy, PartOfSpeech, SENSE_TIER, SenseTier } from '../../common/constants/domain';
import { EntryReview, GeneratedEntry, GeneratedExample, RankedLemma, TranslatedMeaning, TranslationReview, WordForm, WordFormReview } from '../build.types';
import { CollectionSpec } from '../collections/collection.types';
import { JsonlStore } from '../jsonl';
import { Lexicon } from '../lexicon/lexicon.types';
import { CLASH_LOCALE, clashingMeaningIds, translationClashes } from './clashes';
import { headwordForms, leakedForms } from './leaks';
import { lemmaGroups, senseTiers, tierOrder } from './rank';
import { isReviewCurrent } from './review';
import { localizedCatalog, localizedMeaning, SOURCE_LOCALE } from './translate';
import { isTranslationApproved, isTranslationReviewCurrent } from './translation-review';
import { translationRuleProblems } from './translation-rules';
import { meaningStress, PlannedWordForm, plannedWordForms, wordSounds } from './word-forms';

/** A meaning ships in every app locale or not at all. */
export const REQUIRED_LOCALES: readonly string[] = APP_LOCALES;

export interface PlannedLocalization { locale: string; meaningText: string; definitionText: string; exampleTranslations: string[] }

export interface PlannedMeaning {
  meaningId: string;
  lemma: string;
  pos: PartOfSpeech;
  cefrLevel: CefrLevel;
  coreDefinition: string;
  senseTier: SenseTier;
  ipaUs: string;
  /** Stressed syllable of the word's syllables as ipaUs says it; null for one syllable or no syllables yet. */
  stressedIndex: number | null;
  topic: string;
  examples: GeneratedExample[];
  localizations: PlannedLocalization[];
}

export interface LoadPlan {
  collection: { slug: string; title: string; color: string; organizedBy: OrganizedBy };
  topics: { slug: string; title: string; iosIcon: string; meaningIds: string[] }[];
  catalogLocalizations: { locale: string; collection: { title: string; description: string }; topics: Record<string, { title: string; description: string }> }[];
  /** Written by this load; topics may also list meanings another collection's load wrote. */
  meanings: PlannedMeaning[];
  wordForms: PlannedWordForm[];
  report: {
    entries: number; meanings: number; ruleFailures: number; unreviewed: number;
    /** Meanings whose English gloss shows the headword; translations that break a code rule are counted in translationRejected. */
    headwordLeaks: number; rejectedByReview: number; translationClashes: number; unranked: number;
    missingRequiredLocale: number;
    /** Meanings of other collections listed here, and ones those collections no longer load. */
    reused: number; reuseMissing: number; untranslated: Record<string, number>;
    /** Translations with no current review, or rejected by it; neither ships. */
    translationUnreviewed: Record<string, number>; translationRejected: Record<string, number>;
    /** withStress counts meanings; stressMismatch lists meanings whose IPA does not fit the word's syllables. */
    wordForms: ReturnType<typeof plannedWordForms>['report'] & { withStress: number; stressMismatch: string[] };
    /** Reports of the collections loaded into this one (`partOf`). */
    parts?: Record<string, LoadPlan['report']>;
  };
}

/** Everything the load stage writes, decided from build files alone so it can be tested without a model or a database. */
export function buildLoadPlan(
  spec: CollectionSpec, lexicon: Lexicon, entries: GeneratedEntry[], locales: string[], translations: Map<string, JsonlStore<TranslatedMeaning>>,
  ranks: JsonlStore<RankedLemma>, reviews: JsonlStore<EntryReview>, translationReviews: Map<string, JsonlStore<TranslationReview>>,
  wordForms: { forms: JsonlStore<WordForm>; reviews: JsonlStore<WordFormReview> },
  reuse: { meanings: PlannedMeaning[]; missing: number; extended?: Set<string> } = { meanings: [], missing: 0 },
): LoadPlan {
  const rankOf = new Map(lexicon.entries.map((e) => [e.key, spec.rank(e) ?? Number.MAX_SAFE_INTEGER]));
  const untranslated: Record<string, number> = Object.fromEntries(locales.map((l) => [l, 0]));
  const translationUnreviewed: Record<string, number> = Object.fromEntries(locales.map((l) => [l, 0]));
  const translationRejected: Record<string, number> = Object.fromEntries(locales.map((l) => [l, 0]));
  let ruleFailures = 0;
  let headwordLeaks = 0;
  const lexiconByKey = new Map(lexicon.entries.map((e) => [e.key, e]));
  let unranked = 0;
  let unreviewed = 0;
  let rejectedByReview = 0;
  let clashing = 0;
  const vi = translations.get(CLASH_LOCALE);
  const clashes = vi ? clashingMeaningIds(translationClashes(entries, vi)) : new Set<string>();
  let missingRequiredLocale = 0;
  const tiers = new Map<string, SenseTier>();
  for (const group of lemmaGroups(entries, lexicon)) {
    for (const [id, tier] of senseTiers(group, ranks.rows.get(group.lemma)) ?? []) tiers.set(id, tier);
  }

  const meanings = entries.flatMap((entry) => entry.meanings.flatMap((m): PlannedMeaning[] => {
    if (entry.issues[m.meaningId]) { ruleFailures += 1; return []; }
    if (!isReviewCurrent(entry, reviews)) { unreviewed += 1; return []; }
    if (reviews.rows.get(entry.key)!.problems.length > 0) { rejectedByReview += 1; return []; }
    if (clashes.has(m.meaningId)) { clashing += 1; return []; }
    if (!tiers.has(m.meaningId)) { unranked += 1; return []; }
    // A "pick the word for this meaning" question would print its answer.
    const forms = headwordForms(entry.lemma, lexiconByKey.get(entry.key));
    if (leakedForms(m.gloss, forms).length) { headwordLeaks += 1; return []; }
    const localizations = locales.flatMap((locale) => {
      const text = localizedMeaning(locale, entry, m, translations.get(locale) ?? null);
      if (!text) { untranslated[locale] += 1; return []; }
      if (locale !== SOURCE_LOCALE && translationRuleProblems(locale, text, forms).length) { translationRejected[locale] += 1; return []; }
      if (locale !== SOURCE_LOCALE && !isTranslationApproved(text as TranslatedMeaning, translationReviews.get(locale))) {
        if (isTranslationReviewCurrent(text as TranslatedMeaning, translationReviews.get(locale))) translationRejected[locale] += 1;
        else translationUnreviewed[locale] += 1;
        return [];
      }
      return [{ locale, meaningText: text.meaningText, definitionText: text.definitionText, exampleTranslations: text.exampleTranslations }];
    });
    if (REQUIRED_LOCALES.some((locale) => !localizations.some((l) => l.locale === locale))) { missingRequiredLocale += 1; return []; }
    // A use added to a word another collection teaches is ranked alone here, but that word's core is elsewhere.
    const ranked = tiers.get(m.meaningId)!;
    const senseTier = reuse.extended?.has(entry.key) && ranked === SENSE_TIER.CORE ? SENSE_TIER.COMMON : ranked;
    return [{
      meaningId: m.meaningId, lemma: entry.lemma, pos: entry.pos, cefrLevel: m.cefrLevel, coreDefinition: m.definition,
      senseTier, ipaUs: m.ipaUs, stressedIndex: null, topic: m.topic, examples: m.examples, localizations,
    }];
  }));

  const loadedLemmas = new Set(meanings.map((m) => m.lemma));
  const forms = plannedWordForms(wordSounds(entries).filter((w) => loadedLemmas.has(w.lemma)), wordForms.forms, wordForms.reviews);
  const syllablesOf = new Map(forms.planned.map((f) => [f.lemma, f.syllables]));
  const stressMismatch: string[] = [];
  for (const m of meanings) {
    const syllables = syllablesOf.get(m.lemma);
    const stressed = syllables ? meaningStress(m.ipaUs, syllables) : null;
    if (stressed === undefined) stressMismatch.push(`${m.lemma} ${m.ipaUs} ${syllables!.join('·')}`);
    m.stressedIndex = stressed ?? null;
  }

  // Priority first where the collection has one, then easier and more frequent words.
  const priority = (m: PlannedMeaning) => { const e = lexiconByKey.get(`${m.lemma}|${m.pos}`); return e && spec.priority ? spec.priority(e) : 0; };
  const rank = (m: PlannedMeaning) => rankOf.get(`${m.lemma}|${m.pos}`) ?? Number.MAX_SAFE_INTEGER;
  const ranked = [...meanings, ...reuse.meanings].sort((a, b) =>
    priority(a) - priority(b) || CEFR_LEVELS.indexOf(a.cefrLevel) - CEFR_LEVELS.indexOf(b.cefrLevel) || rank(a) - rank(b) || tierOrder(a.senseTier) - tierOrder(b.senseTier));

  return {
    collection: { slug: spec.slug, title: spec.title, color: spec.color, organizedBy: spec.organizedBy ?? ORGANIZED_BY.TOPIC },
    topics: spec.topics.map((t) => ({ slug: t.slug, title: t.title, iosIcon: t.iosIcon, meaningIds: ranked.filter((m) => m.topic === t.slug).map((m) => m.meaningId) })),
    catalogLocalizations: locales.flatMap((locale) => {
      const catalog = localizedCatalog(spec, locale);
      return catalog ? [{ locale, ...catalog }] : [];
    }),
    meanings,
    wordForms: forms.planned,
    report: { entries: entries.length, meanings: meanings.length, ruleFailures, headwordLeaks, unreviewed, rejectedByReview, translationClashes: clashing, unranked, missingRequiredLocale, reused: reuse.meanings.length, reuseMissing: reuse.missing, untranslated, translationUnreviewed, translationRejected, wordForms: { ...forms.report, withStress: meanings.filter((m) => m.stressedIndex !== null).length, stressMismatch } },
  };
}

/**
 * Adds the meanings of collections generated apart (`partOf`) to the main plan's topics, after its own: a part starts
 * at the level where the main collection stops. The main collection keeps its catalog and a word's forms.
 */
export function withParts(main: LoadPlan, parts: { slug: string; plan: LoadPlan }[]): LoadPlan {
  const slugs = new Set(main.topics.map((t) => t.slug));
  for (const { slug, plan } of parts) {
    const stray = plan.topics.filter((t) => t.meaningIds.length > 0 && !slugs.has(t.slug)).map((t) => t.slug);
    if (stray.length) throw new Error(`${slug} lists topics ${main.collection.slug} lacks: ${stray.join(', ')}`);
  }
  const formLemmas = new Set(main.wordForms.map((f) => f.lemma));
  const partForms = parts.flatMap(({ plan }) => plan.wordForms).filter((f) => !formLemmas.has(f.lemma) && formLemmas.add(f.lemma));
  return {
    ...main,
    topics: main.topics.map((t) => ({ ...t, meaningIds: [...t.meaningIds, ...parts.flatMap(({ plan }) => plan.topics.find((p) => p.slug === t.slug)?.meaningIds ?? [])] })),
    meanings: [...main.meanings, ...parts.flatMap(({ plan }) => plan.meanings)],
    wordForms: [...main.wordForms, ...partForms],
    report: { ...main.report, parts: Object.fromEntries(parts.map(({ slug, plan }) => [slug, plan.report])) },
  };
}
