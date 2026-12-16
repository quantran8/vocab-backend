import { POLICY } from '../../config/policy';
import { Rng, shuffle } from '../session-planner/domain/interleave';

const SENSE_SEPARATOR = /[,;/]/;

const shapeOf = (text: string) => {
  const trimmed = text.trim();
  return {
    length: [...trimmed].length,
    senses: trimmed.split(SENSE_SEPARATOR).filter((part) => part.trim()).length,
    hasNote: trimmed.includes('('),
  };
};

// 0 for a twin of the answer; grows as the option would stand out by length, sense count or a "(...)" note.
export function shapeDistance(text: string, answer: string) {
  const a = shapeOf(text);
  const b = shapeOf(answer);
  return Math.abs(Math.log((a.length + 1) / (b.length + 1)))
    + 0.5 * Math.abs(a.senses - b.senses)
    + (a.hasNote === b.hasNote ? 0 : 0.5);
}

/** The widest shape distance pickLookalikes would accept from these candidates; Infinity when there are none. */
export function lookalikeCutoff(texts: string[], answer: string, wanted: number) {
  const distances = texts.filter((text) => text !== answer).map((text) => shapeDistance(text, answer)).sort((x, y) => x - y);
  if (distances.length === 0) return Infinity;
  return distances[Math.min(wanted, distances.length) - 1] + POLICY.newLearning.distractorShapeSlack;
}

/**
 * Picks `wanted` distinct items whose text looks like the answer, so a long "mắc (bệnh), phát sinh (sự cố)"
 * is not the obvious pick among "tốt", "giỏi". Random among near-ties of the closest, so options still vary.
 */
export function pickLookalikes<T>(items: T[], textOf: (item: T) => string, answer: string, wanted: number, rng: Rng) {
  const seen = new Set([answer]);
  const unique = shuffle(items, rng).filter((item) => {
    const text = textOf(item);
    return !seen.has(text) && Boolean(seen.add(text));
  });
  if (unique.length === 0) return [];
  const cutoff = lookalikeCutoff(unique.map(textOf), answer, wanted);
  const shortlist = unique.filter((item) => shapeDistance(textOf(item), answer) <= cutoff);
  return shuffle(shortlist, rng).slice(0, wanted);
}
