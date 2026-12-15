import { CEFR_LEVELS } from '../../common/constants/domain';
import { CollectionSpec } from './collection.types';
import { BUSINESS } from './business';
import { ESSENTIAL } from './essential';

const C1 = CEFR_LEVELS.indexOf('C1');
const UNRANKED_BASE = 10_000;

const semcorTotal = (senses: { count: number }[]) => senses.reduce((n, s) => n + s.count, 0);

// OVP C1–C2 words not taught by another collection, the C1–C2 part of Essential; OVP has no frequency rank: docs/content-sources.md §4.
export const ADVANCED: CollectionSpec = {
  slug: 'advanced-english',
  title: 'Advanced English',
  description: 'Precise, expressive words for confident speakers, from C1 to C2.',
  color: '#7B3FBF',
  partOf: ESSENTIAL.slug,
  promptVersion: 1,
  select: (entry) => entry.cefrSource !== 'ai' && CEFR_LEVELS.indexOf(entry.cefr) >= C1 && !ESSENTIAL.select(entry) && !BUSINESS.select(entry),
  rank: (entry) => entry.ngslRank ?? UNRANKED_BASE - semcorTotal(entry.senses),
  maxLevel: 'C2',
  maxMeanings: () => 3,
  examplesPerMeaning: 2,
  focus: 'This collection is Advanced English for learners who already know everyday English up to B2. Teach the meanings that make this word worth learning at C1–C2; a sense learners already know from a simpler word of the same spelling in another part of speech is not taught here.',
  topics: ESSENTIAL.topics.filter((t) => t.slug !== 'linking-words'),
};
