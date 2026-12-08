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
  const ranked = unique
    .map((item) => ({ item, distance: shapeDistance(textOf(item), answer) }))
    .sort((x, y) => x.distance - y.distance);
  const cutoff = ranked[Math.min(wanted, ranked.length) - 1].distance + POLICY.newLearning.distractorShapeSlack;
  const shortlist = ranked.filter(({ distance }) => distance <= cutoff).map(({ item }) => item);
  return shuffle(shortlist, rng).slice(0, wanted);
}
