import { CefrLevel } from '../../../common/constants/domain';
import { catalogCounts, COUNT_GRAIN, CountGrain, CountRow, withLearned } from './catalog-counts';

const row = (grain: CountGrain, totalWords: number, topicId: string | null = null, level: CefrLevel | null = null): CountRow => ({
  grain, collectionId: 'c', topicId, level, totalWords, learnedWords: 0, totalMeanings: totalWords, learnedMeanings: 0, lastLearnedAt: null,
});

/** cells: topic → words per level; every Word has one level, so totals are sums. */
function rows(cells: Record<string, Partial<Record<CefrLevel, number>>>, unleveled = 0): CountRow[] {
  const out: CountRow[] = [];
  const levelTotals = new Map<CefrLevel, number>();
  let all = unleveled;
  for (const [topicId, byLevel] of Object.entries(cells)) {
    let topic = 0;
    for (const [level, n] of Object.entries(byLevel) as [CefrLevel, number][]) {
      out.push(row(COUNT_GRAIN.CELL, n, topicId, level));
      levelTotals.set(level, (levelTotals.get(level) ?? 0) + n);
      topic += n;
    }
    out.push(row(COUNT_GRAIN.TOPIC, topic, topicId));
    all += topic;
  }
  for (const [level, n] of levelTotals) out.push(row(COUNT_GRAIN.LEVEL, n, null, level));
  if (unleveled) out.push(row(COUNT_GRAIN.LEVEL, unleveled));
  out.push(row(COUNT_GRAIN.COLLECTION, all));
  return out;
}

describe('catalogCounts', () => {
  it('features the topics typical of a level, not the largest', () => {
    const { collections } = catalogCounts(rows({
      work: { A2: 40, B1: 40 },
      shopping: { A2: 30, B1: 2 },
      food: { A2: 20 },
      travel: { A2: 10, B1: 3 },
      science: { A2: 1, B1: 30 },
    }));
    const [a2, b1] = collections.get('c')!.levels;
    expect(a2).toMatchObject({ level: 'A2', topicCount: 5, featuredTopicIds: ['food', 'shopping', 'travel'] });
    // shopping and travel have too few B1 words to be called typical of it.
    expect(b1.featuredTopicIds).toEqual(['science', 'work']);
    // Topics in the level by size, for the level's sheet.
    expect(b1.topics.map((t) => t.topicId)).toEqual(['work', 'science', 'travel', 'shopping']);
  });

  it('skips a topic with too few words in the level', () => {
    const { collections } = catalogCounts(rows({ big: { A1: 50, B1: 50 }, tiny: { A1: 4 } }));
    expect(collections.get('c')!.levels[0].featuredTopicIds).toEqual(['big']);
  });

  it('bounds the level range by levels with a real share and counts unlevelled words apart', () => {
    const { collections } = catalogCounts(rows({ t: { A1: 1, A2: 100, B1: 100, C2: 1 } }, 7));
    expect(collections.get('c')).toMatchObject({ levelRange: { from: 'A2', to: 'B1' }, unleveledWords: 7, totalWords: 209 });
    expect(collections.get('c')!.levels.map((l) => l.level)).toEqual(['A1', 'A2', 'B1', 'C2']);
  });
});

describe('withLearned', () => {
  it('puts progress on the matching grain only and never above the cached total', () => {
    const totals = [row(COUNT_GRAIN.COLLECTION, 5), row(COUNT_GRAIN.TOPIC, 2, 'a'), row(COUNT_GRAIN.TOPIC, 3, 'b')];
    const lastLearnedAt = '2026-12-01 00:00:00+00';
    const learned = [
      { ...row(COUNT_GRAIN.COLLECTION, 4), learnedWords: 4, learnedMeanings: 4, lastLearnedAt },
      { ...row(COUNT_GRAIN.TOPIC, 4, 'a'), learnedWords: 4, learnedMeanings: 4, lastLearnedAt },
      { ...row(COUNT_GRAIN.TOPIC, 1, 'new'), learnedWords: 1, learnedMeanings: 1, lastLearnedAt },
    ];
    expect(withLearned(totals, learned).map((r) => [r.topicId, r.totalWords, r.learnedWords, r.lastLearnedAt])).toEqual([
      [null, 5, 4, lastLearnedAt], ['a', 2, 2, lastLearnedAt], ['b', 3, 0, null],
    ]);
  });
});
