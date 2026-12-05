/**
 * Words on the match board, one Meaning each, no two showing the same gloss. Adding a word may move earlier ones to
 * another of their Meanings but never drops them, so words offered in priority order give the best possible six, and
 * the count is the true maximum: a turn is `ready` exactly when a board can be built.
 */
export class PairPicker<M extends { key: string; glossKey: string }> {
  private readonly holder = new Map<string, M>();

  constructor(private readonly meaningsByWord: ReadonlyMap<string, readonly M[]>) {}

  get pairs() { return [...this.holder.values()]; }

  /** False when no arrangement fits this word; it never will, however many words are added later. */
  add(key: string, seen = new Set<string>()): boolean {
    for (const meaning of this.meaningsByWord.get(key) ?? []) {
      if (seen.has(meaning.glossKey)) continue;
      seen.add(meaning.glossKey);
      const held = this.holder.get(meaning.glossKey);
      if (held && !this.add(held.key, seen)) continue;
      this.holder.set(meaning.glossKey, meaning);
      return true;
    }
    return false;
  }
}

/** How many distinct pairs the Meanings can make, counting no further than `limit`. */
export function countPairs(meanings: readonly { key: string; glossKey: string }[], limit: number) {
  const byWord = Map.groupBy(meanings, (m) => m.key);
  const picker = new PairPicker(byWord);
  for (const key of byWord.keys()) {
    if (picker.pairs.length >= limit) break;
    picker.add(key);
  }
  return picker.pairs.length;
}
