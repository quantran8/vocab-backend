import { wordMilestone } from './word-milestone';

describe('wordMilestone', () => {
  it.each([
    [0, 10, null],
    [49, 50, 50],
    [50, 60, null],
    [96, 104, 100],
    [240, 250, 250],
    [499, 503, 500],
    [510, 999, null],
    [998, 1003, 1000],
    [1000, 1001, null],
    [1995, 2010, 2000],
    [11_990, 12_000, 12_000],
  ])('%i → %i words gives %s', (before, after, words) => {
    expect(wordMilestone({ before, after })).toEqual(words && { words });
  });

  it('keeps only the highest of several crossed at once', () => {
    expect(wordMilestone({ before: 40, after: 260 })).toEqual({ words: 250 });
  });

  it('is null when no new word was learned', () => {
    expect(wordMilestone({ before: 100, after: 100 })).toBeNull();
  });
});
