import { describe, expect, it } from 'vitest';
import { ReuseInput, reuseProblems, toReusedEntries } from './reuse';

const input: ReuseInput = {
  topics: [],
  entries: [{
    key: 'climb|verb', from: 'essential-english', topicHint: 'data-trends',
    meanings: ['m1', 'm2'].map((id) => ({ id, gloss: 'go up', definition: 'x', cefrLevel: 'A1' as const, example: 'x' })),
  }],
};
const pick = (...ids: string[]) => ({ entries: [{ key: 'climb|verb', meanings: ids.map((id) => ({ id, topic: 'data-trends' })) }] });

describe('reuse', () => {
  it('rejects a missing entry, an unknown meaning and a repeated one', () => {
    expect(reuseProblems(input, { entries: [] })).toEqual(['climb|verb: missing']);
    expect(reuseProblems(input, pick('m3'))).toEqual(['climb|verb: unknown meaning m3']);
    expect(reuseProblems(input, pick('m2', 'm2'))).toHaveLength(1);
    expect(reuseProblems(input, pick())).toEqual([]);
  });

  it('stores which collection the meanings come from', () => {
    expect(toReusedEntries(input, pick('m2'), 'm')).toEqual([
      { key: 'climb|verb', from: 'essential-english', meanings: [{ meaningId: 'm2', topic: 'data-trends' }], model: 'm' },
    ]);
  });
});
