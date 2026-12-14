import { PROMPT_TYPE, PromptType, TEMPLATE, Template, VARIANT, Variant } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';

export type Rng = () => number;

export interface LearnSlot { kind: 'learn'; meaningIndex: number }
export interface TaskSlot {
  kind: 'task'; meaningIndex: number; template: Template; variant: Variant; isFirstRecall: boolean;
  /** Gloss prompt modality; unset lets the builder pick at random. */
  prompt?: PromptType;
}
export type PlanSlot = LearnSlot | TaskSlot;

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Keeps a Meaning out of adjacent rounds' boundary, so its answer never directly precedes its own task.
function roundOrder(count: number, previousLast: number | undefined, rng: Rng) {
  const order = shuffle(Array.from({ length: count }, (_, i) => i), rng);
  if (count > 1 && order[0] === previousLast) [order[0], order[1]] = [order[1], order[0]];
  return order;
}

/** Chance that a word of this many graphemes is typed at the first recall rather than reordered. */
export function recallTypingWeight(length: number) {
  const { flyReorderMinTiles, flyReorderMaxTiles } = POLICY.practice;
  if (length < flyReorderMinTiles || length > flyReorderMaxTiles) return 1;
  return POLICY.newLearning.recallTypingByLength.find((band) => length <= band.maxLength)?.weight ?? 1;
}

const pickRecall = (length: number, rng: Rng) =>
  rng() < recallTypingWeight(length)
    ? { template: TEMPLATE.TYPING, variant: VARIANT.MEANING_RECALL }
    : { template: TEMPLATE.FLY_REORDER, variant: VARIANT.SPELLING_RECALL };

// Even batches of at most introBatchSize: only a count of 1 gives a batch of one.
function batchSizes(count: number) {
  const batches = Math.ceil(count / POLICY.newLearning.introBatchSize);
  return Array.from({ length: batches }, (_, i) => Math.floor((count + i) / batches));
}

/** Per batch of up to 3 Meanings: their learn cards back to back, then the trial cycle interleaved. `wordLengths` has one entry per Meaning, in graphemes. */
export function planNewMeanings(wordLengths: readonly number[], rng: Rng, speaking = false): PlanSlot[] {
  const slots: PlanSlot[] = [];
  let offset = 0;
  for (const size of batchSizes(wordLengths.length)) {
    slots.push(...planBatch(wordLengths.slice(offset, offset + size), offset, rng, speaking));
    offset += size;
  }
  return slots;
}

/** Trial cycle per Meaning: text gloss -> reverseGloss -> typing|flyReorder -> [recording] -> audio gloss, interleaved. */
function planBatch(wordLengths: readonly number[], offset: number, rng: Rng, speaking: boolean): PlanSlot[] {
  const count = wordLengths.length;
  const slots: PlanSlot[] = [];
  const task = (meaningIndex: number, template: Template, variant: Variant, isFirstRecall = false, prompt?: PromptType): TaskSlot => ({
    kind: 'task', meaningIndex: meaningIndex + offset, template, variant, isFirstRecall, ...(prompt && { prompt }),
  });

  let last: number | undefined;
  const round = (add: (meaningIndex: number) => void) => {
    const order = roundOrder(count, last, rng);
    order.forEach(add);
    last = order.at(-1);
  };

  for (let i = 0; i < count; i += 1) slots.push({ kind: 'learn', meaningIndex: i + offset });
  // Read first, right after the card; heard last, so the two glosses test different things.
  round((i) => slots.push(task(i, TEMPLATE.SELECT, VARIANT.GLOSS, false, PROMPT_TYPE.TEXT)));
  round((i) => slots.push(task(i, TEMPLATE.SELECT, VARIANT.REVERSE_GLOSS)));
  round((i) => {
    const recall = pickRecall(wordLengths[i], rng);
    slots.push(task(i, recall.template, recall.variant, true));
  });
  if (speaking) round((i) => slots.push(task(i, TEMPLATE.RECORDING, VARIANT.SCRIPTED_PRONUNCIATION)));
  round((i) => slots.push(task(i, TEMPLATE.SELECT, VARIANT.GLOSS, false, PROMPT_TYPE.AUDIO)));
  return slots;
}

export function pickWeighted<T>(entries: readonly { value: T; weight: number }[], rng: Rng): T | undefined {
  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  if (total <= 0) return undefined;
  let cursor = rng() * total;
  for (const entry of entries) {
    cursor -= entry.weight;
    if (cursor < 0) return entry.value;
  }
  return entries.at(-1)?.value;
}
