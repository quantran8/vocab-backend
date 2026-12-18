import { describe, expect, it } from 'vitest';
import { parseWordList } from './word-list';

describe('parseWordList', () => {
  it('keeps only words marked keep and reads their levels', () => {
    const words = parseWordList([
      'lemma\tdecision\tpriority\ttopic\tlevels\tlevel_source\tzipf',
      'transplant\tkeep\trecognition\thealth-lifestyle\tnoun:B2,verb:C1\tai\t3.5',
      'fever\tdrop\t-\thealth-lifestyle\tnoun:A2\tcefrj\t4.2',
    ].join('\n'));
    expect(words).toEqual([{
      lemma: 'transplant', topic: 'health-lifestyle', priority: 2, levels: new Map([['noun', 'B2'], ['verb', 'C1']]), aiLevels: true, zipf: 3.5,
    }]);
  });
});
