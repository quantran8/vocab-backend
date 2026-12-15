import { describe, expect, it } from 'vitest';
import { GeneratedEntry } from '../build.types';
import { mergeTaught, ReuseInput, reuseProblems, toReusedEntries } from './reuse';

const input: ReuseInput = {
  topics: [],
  entries: [{
    key: 'climb|verb', from: 'essential-english', topicHint: 'data-trends',
    meanings: ['m1', 'm2'].map((id) => ({ id, gloss: 'go up', definition: 'x', cefrLevel: 'A1' as const, example: 'x' })),
  }],
};
const pick = (...ids: string[]) => ({ entries: [{ key: 'climb|verb', meanings: ids.map((id) => ({ id, topic: 'data-trends' })), missing: null as string | null }] });
const withMissing = (missing: string, ...ids: string[]) => ({ entries: [{ ...pick(...ids).entries[0], missing }] });

describe('reuse', () => {
  it('rejects a missing entry, an unknown meaning and a repeated one', () => {
    expect(reuseProblems(input, { entries: [] })).toEqual(['climb|verb: missing']);
    expect(reuseProblems(input, pick('m3'))).toEqual(['climb|verb: unknown meaning m3']);
    expect(reuseProblems(input, pick('m2', 'm2'))).toHaveLength(1);
    expect(reuseProblems(input, pick())).toEqual([]);
  });

  it('keeps a missing use only next to a reused meaning', () => {
    expect(reuseProblems(input, withMissing('rise in rank'))).toHaveLength(1);
    expect(reuseProblems(input, withMissing(' ', 'm1'))).toHaveLength(1);
    expect(reuseProblems(input, withMissing('rise in rank', 'm1'))).toEqual([]);
    expect(toReusedEntries(input, withMissing('rise in rank', 'm1'), 'm')[0].missing).toBe('rise in rank');
  });

  it('stores which collection the meanings come from', () => {
    expect(toReusedEntries(input, pick('m2'), 'm')).toEqual([
      { key: 'climb|verb', from: 'essential-english', meanings: [{ meaningId: 'm2', topic: 'data-trends' }], model: 'm' },
    ]);
  });

  it('offers the meanings of every source, not only the first that teaches the word', () => {
    const entry = (...ids: string[]) => ({ key: 'absorb|verb', meanings: ids.map((meaningId) => ({ meaningId })) }) as unknown as GeneratedEntry;
    const taught = mergeTaught([
      { from: 'business-english', entries: [entry('cost')] },
      { from: 'ielts-vocabulary', entries: [entry('cost', 'liquid')] },
    ]).get('absorb|verb')!;
    expect(taught.from).toBe('business-english');
    expect(taught.generated.meanings.map((m) => m.meaningId)).toEqual(['cost', 'liquid']);
  });
});
