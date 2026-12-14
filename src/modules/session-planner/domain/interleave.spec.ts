import { PROMPT_TYPE, TEMPLATE, VARIANT } from '../../../common/constants/domain';
import { pickWeighted, planNewMeanings, PlanSlot, TaskSlot } from './interleave';

const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const words = (count: number, length = 5) => Array.from({ length: count }, () => length);
const tasks = (slots: PlanSlot[]) => slots.filter((s): s is TaskSlot => s.kind === 'task');

describe('planNewMeanings', () => {
  it('C29 C30 gives every Meaning all mandatory groups', () => {
    const slots = planNewMeanings(words(3), seeded(7));
    for (const m of [0, 1, 2]) {
      const mine = tasks(slots).filter((t) => t.meaningIndex === m).map((t) => t.template);
      expect(mine.filter((t) => t === TEMPLATE.SELECT)).toHaveLength(3);
      expect(mine).not.toContain(TEMPLATE.RECORDING);
      expect(mine.filter((t) => t === TEMPLATE.TYPING || t === TEMPLATE.FLY_REORDER)).toHaveLength(1);
    }
  });

  it('adds one recording per Meaning only when speaking is on', () => {
    const slots = planNewMeanings(words(3), seeded(7), true);
    for (const m of [0, 1, 2]) {
      expect(tasks(slots).filter((t) => t.meaningIndex === m && t.template === TEMPLATE.RECORDING)).toHaveLength(1);
    }
  });

  it('C34 interleaves instead of grouping AAAAA/BBBBB', () => {
    for (let seed = 1; seed < 50; seed += 1) {
      const order = tasks(planNewMeanings(words(3), seeded(seed), seed % 2 === 0)).map((t) => t.meaningIndex);
      order.slice(1).forEach((value, i) => expect(value).not.toBe(order[i]));
    }
  });

  it('keeps recall after select and before recording', () => {
    const list = tasks(planNewMeanings(words(2), seeded(3), true));
    for (const m of [0, 1]) {
      const mine = list.filter((t) => t.meaningIndex === m);
      expect(mine[2].isFirstRecall).toBe(true);
      expect(mine[3].template).toBe(TEMPLATE.RECORDING);
    }
  });

  it('asks the first gloss by text and the last by audio', () => {
    for (const speaking of [false, true]) {
      const list = tasks(planNewMeanings(words(3), seeded(11), speaking));
      for (const m of [0, 1, 2]) {
        const mine = list.filter((t) => t.meaningIndex === m);
        expect(mine[0]).toMatchObject({ template: TEMPLATE.SELECT, variant: VARIANT.GLOSS, prompt: PROMPT_TYPE.TEXT });
        expect(mine.at(-1)).toMatchObject({ template: TEMPLATE.SELECT, variant: VARIANT.GLOSS, prompt: PROMPT_TYPE.AUDIO });
        mine.slice(1, -1).forEach((t) => expect(t.prompt).toBeUndefined());
      }
    }
  });

  it('randomizes typing and flyReorder at the recall slot', () => {
    const picks = Array.from({ length: 60 }, (_, seed) => tasks(planNewMeanings(words(1), seeded((seed + 1) * 715_827_883)))[2].template);
    expect(new Set(picks)).toEqual(new Set([TEMPLATE.TYPING, TEMPLATE.FLY_REORDER]));
  });

  it('types very short and very long words, and mostly reorders the longer ones in between', () => {
    const typed = (length: number) =>
      tasks(planNewMeanings(words(600, length), seeded(9))).filter((t) => t.isFirstRecall && t.template === TEMPLATE.TYPING).length / 600;
    for (const length of [1, 2, 3, 9, 14]) expect(typed(length)).toBe(1);
    for (const length of [4, 5]) expect(typed(length)).toBeCloseTo(0.7, 1);
    for (const length of [6, 8]) expect(typed(length)).toBeCloseTo(0.25, 1);
  });

  it('matches each length to its own Meaning across batches', () => {
    const lengths = [3, 6, 3, 6, 3, 6, 3];
    for (let seed = 1; seed < 30; seed += 1) {
      const recalls = tasks(planNewMeanings(lengths, seeded(seed))).filter((t) => t.isFirstRecall);
      recalls.filter((t) => lengths[t.meaningIndex] === 3).forEach((t) => expect(t.template).toBe(TEMPLATE.TYPING));
    }
  });

  it('introduces Meanings in batches of 2-3 before any practice', () => {
    for (const [count, sizes] of [[1, [1]], [3, [3]], [4, [2, 2]], [5, [2, 3]], [7, [2, 2, 3]]] as const) {
      const slots = planNewMeanings(words(count), seeded(5));
      let at = 0;
      for (const size of sizes) {
        expect(slots.slice(at, at + size).every((s) => s.kind === 'learn')).toBe(true);
        expect(slots[at + size].kind).toBe('task');
        const next = slots.findIndex((s, i) => i > at + size && s.kind === 'learn');
        at = next === -1 ? slots.length : next;
      }
      expect(slots.filter((s) => s.kind === 'learn')).toHaveLength(count);
    }
  });

  it('plans nothing for zero Meanings', () => {
    expect(planNewMeanings(words(0), seeded(1))).toEqual([]);
  });
});

describe('pickWeighted', () => {
  it('ignores zero weights and handles empty input', () => {
    expect(pickWeighted([{ value: 'a', weight: 0 }, { value: 'b', weight: 1 }], seeded(1))).toBe('b');
    expect(pickWeighted([], seeded(1))).toBeUndefined();
  });
});
