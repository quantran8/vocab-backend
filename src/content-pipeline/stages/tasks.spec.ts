import { describe, expect, it } from 'vitest';
import { GeneratedEntry } from '../build.types';
import { completeGroups } from './tasks';

const entry = (lemma: string, pos: string) => ({ key: `${lemma}|${pos}`, lemma, pos }) as unknown as GeneratedEntry;

describe('completeGroups', () => {
  it('ignores a stored part of speech the collection dropped, and holds back a word with one still missing', () => {
    const groups = [
      { lemma: 'pedestrian', entries: [entry('pedestrian', 'noun'), entry('pedestrian', 'adjective')] },
      { lemma: 'decay', entries: [entry('decay', 'verb')] },
    ];
    const selected = [entry('pedestrian', 'noun'), entry('decay', 'verb'), entry('decay', 'noun')];
    expect(completeGroups(selected, groups).map((g) => g.entries.map((e) => e.key))).toEqual([['pedestrian|noun']]);
  });
});
