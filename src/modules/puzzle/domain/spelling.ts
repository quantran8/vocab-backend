import { SpellingError } from './puzzle-plan';

export interface Misspelling { id: string; shown: string; wrongIndex: number; correctFix: string; decoys: string[] }
type Mistake = Pick<SpellingError, 'wrongIndex' | 'correctFix'>;

/** '' deletes the letter. */
const replaceAt = (text: string, index: number, letter: string) => text.slice(0, index) + letter + text.slice(index + 1);
const isVowel = (letter: string) => letter !== '' && 'aeiouy'.includes(letter);

/** From the last letter to the first, so a deletion never moves an index still to come. */
export const applyFixes = (shown: string, mistakes: Mistake[]) =>
  mistakes.toSorted((a, b) => b.wrongIndex - a.wrongIndex).reduce((text, m) => replaceAt(text, m.wrongIndex, m.correctFix), shown);

export const isVowelSwap = (m: Misspelling) => isVowel(m.shown[m.wrongIndex]) && isVowel(m.correctFix);

/** With one letter too many in a run of equal letters, any of them is the extra one. */
export function hitsMistake(shown: string, { wrongIndex, correctFix }: Mistake, letterIndex: number) {
  if (letterIndex === wrongIndex) return true;
  if (correctFix !== '') return false;
  const run = shown.slice(Math.min(letterIndex, wrongIndex), Math.max(letterIndex, wrongIndex) + 1);
  return [...run].every((letter) => letter === shown[wrongIndex]);
}

/**
 * One word carrying every given misspelling, indexes recomputed; null when two of them have no correct letter
 * between them, or when leaving one unfixed would still spell the lemma.
 */
export function combineMisspellings(lemma: string, misspellings: Misspelling[]): { shown: string; errors: (Mistake & { source: Misspelling })[] } | null {
  // A misspelling's wrongIndex is also its position in the lemma: an extra letter goes in before it, a wrong one replaces it.
  const ordered = misspellings.toSorted((a, b) => a.wrongIndex - b.wrongIndex);
  const end = (m: Misspelling) => m.wrongIndex + (m.correctFix === '' ? 0 : 1);
  if (ordered.some((m, i) => i > 0 && m.wrongIndex - end(ordered[i - 1]) < 1)) return null;

  let shown = lemma;
  for (const m of ordered.toReversed()) shown = shown.slice(0, m.wrongIndex) + m.shown[m.wrongIndex] + shown.slice(end(m));
  let extra = 0;
  const errors = ordered.map((source) => {
    const error = { source, wrongIndex: source.wrongIndex + extra, correctFix: source.correctFix };
    if (source.correctFix === '') extra += 1;
    return error;
  });
  const isSound = applyFixes(shown, errors) === lemma && errors.every((e) => applyFixes(shown, errors.filter((o) => o !== e)) !== lemma);
  return isSound ? { shown, errors } : null;
}

/** Every group of 1 to `max` misspellings that fit in one word, by size. */
export function combinableGroups(lemma: string, misspellings: Misspelling[], max: number): Map<number, Misspelling[][]> {
  const bySize = new Map<number, Misspelling[][]>();
  let previous: Misspelling[][] = [[]];
  for (let size = 1; size <= max && previous.length > 0; size += 1) {
    previous = previous.flatMap((group) => misspellings
      .slice(group.length === 0 ? 0 : misspellings.indexOf(group[group.length - 1]) + 1)
      .map((m) => [...group, m])
      .filter((g) => combineMisspellings(lemma, g)));
    if (previous.length > 0) bySize.set(size, previous);
  }
  return bySize;
}
