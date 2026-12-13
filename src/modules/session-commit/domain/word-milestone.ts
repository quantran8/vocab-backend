import { POLICY } from '../../../config/policy';

/** Different Words with a learned Meaning, before and after the commit. The count never falls, so each milestone is crossed once. */
export interface WordCount { before: number; after: number }

/** The highest milestone crossed, or null. Crossing counts, not landing on it: 96 → 104 is 100. */
export function wordMilestone({ before, after }: WordCount) {
  const { first, every } = POLICY.wordMilestones;
  const words = Math.max(0, ...first.filter((m) => m <= after), Math.floor(after / every) * every);
  return words > before ? { words } : null;
}
