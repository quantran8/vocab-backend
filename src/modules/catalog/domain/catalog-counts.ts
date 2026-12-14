import { CEFR_LEVELS, CefrLevel } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';

export const COUNT_GRAIN = { COLLECTION: 'collection', TOPIC: 'topic', LEVEL: 'level', CELL: 'cell' } as const;
export type CountGrain = (typeof COUNT_GRAIN)[keyof typeof COUNT_GRAIN];

export type Counts = { totalWords: number; learnedWords: number; totalMeanings: number; learnedMeanings: number };

/**
 * One row per grain: a collection, a topic, a level of a collection, or a level × topic cell.
 * Each Word has one level per collection, so a topic's words split across its levels without overlap.
 */
export type CountRow = Counts & {
  grain: CountGrain;
  collectionId: string;
  topicId: string | null;
  /** Null on a level or cell row: the Words without a level. */
  level: CefrLevel | null;
  lastLearnedAt: string | null;
};

export interface LevelView {
  level: CefrLevel;
  totalWords: number;
  learnedWords: number;
  topicCount: number;
  /** The topics most typical of this level, not the largest: the largest are the same at every level. */
  featuredTopicIds: string[];
  topics: { topicId: string; totalWords: number; learnedWords: number }[];
}

export interface CollectionCounts extends Counts {
  levelRange: { from: CefrLevel; to: CefrLevel } | null;
  levels: LevelView[];
  unleveledWords: number;
}

export interface TopicCounts extends Counts { lastLearnedAt: string | null }

const ZERO: Counts = { totalWords: 0, learnedWords: 0, totalMeanings: 0, learnedMeanings: 0 };
const counts = ({ totalWords, learnedWords, totalMeanings, learnedMeanings }: Counts): Counts => ({ totalWords, learnedWords, totalMeanings, learnedMeanings });

const rowKey = (r: CountRow) => [r.grain, r.collectionId, r.topicId, r.level].join('|');

/** Puts the learner's counts on the cached totals. Capped at the total: content may have changed since the totals were read. */
export function withLearned(totals: CountRow[], learned: CountRow[]): CountRow[] {
  const byKey = new Map(learned.map((r) => [rowKey(r), r]));
  return totals.map((total) => {
    const own = byKey.get(rowKey(total));
    return own ? {
      ...total,
      learnedWords: Math.min(own.learnedWords, total.totalWords),
      learnedMeanings: Math.min(own.learnedMeanings, total.totalMeanings),
      lastLearnedAt: own.lastLearnedAt,
    } : total;
  });
}

export function catalogCounts(rows: CountRow[]) {
  const topics = new Map<string, TopicCounts>();
  const collections = new Map<string, CollectionCounts>();
  for (const [collectionId, group] of Map.groupBy(rows, (r) => r.collectionId)) {
    const total = group.find((r) => r.grain === COUNT_GRAIN.COLLECTION);
    const topicRows = group.filter((r) => r.grain === COUNT_GRAIN.TOPIC);
    const levelRows = group.filter((r) => r.grain === COUNT_GRAIN.LEVEL);
    const cells = group.filter((r) => r.grain === COUNT_GRAIN.CELL && r.level !== null);
    for (const t of topicRows) topics.set(t.topicId!, { ...counts(t), lastLearnedAt: t.lastLearnedAt });
    // Levelled words only: unlevelled ones belong to no level, so they are neither "here" nor "elsewhere".
    const topicLevelled = new Map<string, number>();
    for (const c of cells) topicLevelled.set(c.topicId!, (topicLevelled.get(c.topicId!) ?? 0) + c.totalWords);
    const levelled = levelRows.reduce((sum, r) => sum + (r.level === null ? 0 : r.totalWords), 0);
    const levels = CEFR_LEVELS.flatMap((level) => {
      const row = levelRows.find((r) => r.level === level);
      if (!row || row.totalWords === 0) return [];
      const inLevel = cells.filter((c) => c.level === level && c.totalWords > 0)
        .sort((a, b) => b.totalWords - a.totalWords || a.topicId!.localeCompare(b.topicId!));
      return [{
        level,
        totalWords: row.totalWords,
        learnedWords: row.learnedWords,
        topicCount: inLevel.length,
        featuredTopicIds: featured(inLevel, row.totalWords, levelled, topicLevelled),
        topics: inLevel.map((c) => ({ topicId: c.topicId!, totalWords: c.totalWords, learnedWords: c.learnedWords })),
      }];
    });
    collections.set(collectionId, {
      ...(total ? counts(total) : ZERO),
      levelRange: levelRange(levels),
      levels,
      unleveledWords: levelRows.find((r) => r.level === null)?.totalWords ?? 0,
    });
  }
  return { collections, topics };
}

/** Lowest to highest level holding at least `levelRangeMinShare` of the levelled words, so a few stray Meanings do not widen it. */
function levelRange(levels: LevelView[]) {
  const levelled = levels.reduce((sum, l) => sum + l.totalWords, 0);
  const kept = levels.filter((l) => l.totalWords / levelled >= POLICY.catalog.levelRangeMinShare);
  return kept.length ? { from: kept[0].level, to: kept[kept.length - 1].level } : null;
}

/**
 * Ranks a level's topics by lift: the topic's share of this level's words over its share of the other levels' words
 * (add-one smoothed). Ties go to the larger topic.
 */
function featured(cells: CountRow[], levelWords: number, levelled: number, topicLevelled: Map<string, number>) {
  const { featuredTopicsPerLevel, featuredTopicMinWords } = POLICY.catalog;
  const otherWords = levelled - levelWords;
  return cells
    .filter((c) => c.totalWords >= featuredTopicMinWords)
    .map((c) => {
      const elsewhere = topicLevelled.get(c.topicId!)! - c.totalWords;
      return { topicId: c.topicId!, words: c.totalWords, lift: (c.totalWords / levelWords) / ((elsewhere + 1) / (otherWords + 1)) };
    })
    .sort((a, b) => b.lift - a.lift || b.words - a.words || a.topicId.localeCompare(b.topicId))
    .slice(0, featuredTopicsPerLevel)
    .map((c) => c.topicId);
}
