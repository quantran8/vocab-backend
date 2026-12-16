import { ASSESSMENT_INTENT, NEW_ITEM_KIND, PROMPT_TYPE, SESSION_MODE, TASK_PHASE, TEMPLATE } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { DistractorView, MeaningSnapshot } from '../../practice-resolver/task.types';
import { buildPlan, PlannedLearn, PlannedTask, PlanInput } from './plan-builder';

const snapshot = (lemma: string): MeaningSnapshot => ({
  wordId: `w-${lemma}`, lemma, typeId: 't', partOfSpeech: 'verb', meaningId: `m-${lemma}`, cefrLevel: 'B1',
  meaningText: `nghĩa ${lemma}`, definitionText: 'def',
  pronunciations: [{ id: `p-${lemma}`, accentLocale: 'en-US', ipa: '/x/', audioUrl: 'https://cdn.example.com/a.mp3' }],
  examples: [],
});
const pool: DistractorView[] = ['one', 'two', 'three', 'four'].map((w) => ({ wordId: `w-${w}`, lemma: w, meaningText: `nghĩa ${w}` }));

const plan = (mode: PlanInput['mode'], targets: MeaningSnapshot[], overrides: Partial<PlanInput['ctx']> = {}) =>
  buildPlan({
    mode, newTargets: [], reviewTargets: targets, pool, curated: [], proficiency: null, rng: () => 0.5,
    ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true, ...overrides },
  }).filter((s): s is PlannedTask => s.kind === 'task');

describe('Speaking practice', () => {
  it('gives each target one recording with a meaning cue, in the planner\'s order', () => {
    const words = ['clarify', 'achieve', 'borrow'].map(snapshot);
    const steps = plan(SESSION_MODE.SPEAKING_PRACTICE, words);
    expect(steps.map((s) => s.task.template)).toEqual([TEMPLATE.RECORDING, TEMPLATE.RECORDING, TEMPLATE.RECORDING]);
    expect(steps.map((s) => s.task.targets[0].pronunciationId)).toEqual(words.map((w) => w.pronunciations[0].id));
    expect(steps.every((s) => s.phase === TASK_PHASE.SPEAKING_PRACTICE && s.task.clientPayload.meaningCue)).toBe(true);
  });

  it('skips a target with no pronunciation in the accent', () => {
    expect(plan(SESSION_MODE.SPEAKING_PRACTICE, [{ ...snapshot('borrow'), pronunciations: [] }])).toEqual([]);
  });
});

describe('Weak practice', () => {
  it('is mixed meaning practice, not a skill drill', () => {
    const steps = plan(SESSION_MODE.WEAK_WORDS_PRACTICE, [snapshot('clarify')], { audioPlayback: false });
    expect(steps).toHaveLength(1);
    expect(steps[0].task.clientPayload.prompt!.type).toBe(PROMPT_TYPE.TEXT);
    expect([ASSESSMENT_INTENT.MEANING_RECALL, ASSESSMENT_INTENT.MEANING_RECOGNITION]).toContain(steps[0].task.serverEvaluation.intent);
  });
});

describe('Daily review', () => {
  const words = ['clarify', 'achieve', 'borrow', 'gather', 'notice'].map(snapshot);
  const daily = (input: Partial<PlanInput> = {}, rng: () => number = () => 0.5) =>
    buildPlan({
      mode: SESSION_MODE.DAILY, newTargets: [], reviewTargets: words, pool, curated: [], proficiency: null, rng,
      ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true },
      ...input,
    }).filter((s): s is PlannedTask => s.kind === 'task');

  it('gives each due word exactly one meaning task, never a skill-only task', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      let state = seed + 1;
      const rng = () => ((state = (state * 16807) % 2147483647) / 2147483647);
      const steps = daily({}, rng);
      expect(steps.map((s) => s.task.targets[0].meaningId).sort()).toEqual(words.map((w) => w.meaningId).sort());
      for (const { task } of steps) {
        expect([ASSESSMENT_INTENT.MEANING_RECALL, ASSESSMENT_INTENT.MEANING_RECOGNITION]).toContain(task.serverEvaluation.intent);
        expect([TEMPLATE.RECORDING, TEMPLATE.MATCH]).not.toContain(task.template);
      }
    }
  });

  it('asks a stable due word mostly as recall, a fragile one mostly as recognition', () => {
    const { minStabilityDays } = POLICY.review.stableReview;
    const recallShare = (stability: number) => {
      const reviewStability = new Map(words.map((w) => [w.meaningId, stability]));
      let state = 1;
      const rng = () => ((state = (state * 16807) % 2147483647) / 2147483647);
      const steps = Array.from({ length: 100 }, () => daily({ reviewStability }, rng)).flat();
      return steps.filter((s) => s.task.serverEvaluation.intent === ASSESSMENT_INTENT.MEANING_RECALL).length / steps.length;
    };
    expect(recallShare(minStabilityDays - 1)).toBeLessThan(0.5);
    expect(recallShare(minStabilityDays)).toBeGreaterThan(0.6);
  });

  it('speaking on adds capped recordings, each after its word\'s meaning task', () => {
    const many = Array.from({ length: POLICY.review.dailySpeakingCap + 3 }, (_, i) => snapshot(`word${i}`));
    for (let seed = 0; seed < 20; seed += 1) {
      let state = seed + 1;
      const rng = () => ((state = (state * 16807) % 2147483647) / 2147483647);
      const steps = daily({ reviewTargets: many, speaking: true }, rng);
      const recordings = steps.filter((s) => s.task.template === TEMPLATE.RECORDING);
      expect(recordings).toHaveLength(POLICY.review.dailySpeakingCap);
      for (const { task } of recordings) expect(task.clientPayload.meaningCue).toBeDefined();
      for (const recording of recordings) {
        const pronunciationId = recording.task.targets[0].pronunciationId;
        const meaning = steps.findIndex((s) => s.task.template !== TEMPLATE.RECORDING && `p-${s.task.targets[0].meaningId!.slice(2)}` === pronunciationId);
        expect(meaning).toBeLessThan(steps.indexOf(recording));
      }
      expect(steps.filter((s) => s.task.template !== TEMPLATE.RECORDING)).toHaveLength(many.length);
    }
  });

  it('recordings go to the due words first in speaking order, whatever the rng', () => {
    const many = Array.from({ length: POLICY.review.dailySpeakingCap + 3 }, (_, i) => snapshot(`word${i}`));
    // Reverse of the review order, so the pick cannot come from the planner's FSRS order.
    const speakingOrder = new Map(many.map((t, i) => [t.meaningId, many.length - i]));
    const expected = many.slice(-POLICY.review.dailySpeakingCap).map((t) => `p-${t.lemma}`).sort();
    for (let seed = 0; seed < 20; seed += 1) {
      let state = seed + 1;
      const rng = () => ((state = (state * 16807) % 2147483647) / 2147483647);
      const steps = daily({ reviewTargets: many, speaking: true, speakingOrder }, rng);
      const spoken = steps.filter((s) => s.task.template === TEMPLATE.RECORDING).map((s) => s.task.targets[0].pronunciationId);
      expect(spoken.sort()).toEqual(expected);
    }
  });

  it('meanings that share a spelling and IPA get one recording, the first in speaking order', () => {
    const sense = (id: string, ipa: string): MeaningSnapshot => {
      const base = snapshot('bank');
      return { ...base, meaningId: `m-${id}`, pronunciations: [{ ...base.pronunciations[0], id: `p-${id}`, ipa }] };
    };
    const targets = [sense('a', '/bæŋk/'), sense('b', '/bæŋk/'), sense('c', '/bɑŋk/')];
    const speakingOrder = new Map([['m-a', 3], ['m-b', 1], ['m-c', 2]]);
    const steps = daily({ reviewTargets: targets, speaking: true, speakingOrder });
    const spoken = steps.filter((s) => s.task.template === TEMPLATE.RECORDING);
    expect(spoken.map((s) => s.task.targets[0].pronunciationId).sort()).toEqual(['p-b', 'p-c']);
    expect(spoken.map((s) => s.task.clientPayload.ipa).sort()).toEqual(['/bæŋk/', '/bɑŋk/']);
  });

  it('speaking off, or outside Daily, adds no recording', () => {
    expect(daily({ speaking: false }).some((s) => s.task.template === TEMPLATE.RECORDING)).toBe(false);
    const learning = buildPlan({
      mode: SESSION_MODE.DAILY, newTargets: [snapshot('borrow')], reviewTargets: [], pool, curated: [], proficiency: null, rng: () => 0.5,
      ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true },
    });
    expect(learning.some((s) => s.kind === 'task' && s.task.template === TEMPLATE.RECORDING)).toBe(false);
  });

  it('a new word\'s recording is read from the word, with no meaning cue', () => {
    const steps = buildPlan({
      mode: SESSION_MODE.DAILY, newTargets: [snapshot('borrow')], reviewTargets: [], pool, curated: [], proficiency: null, rng: () => 0.5, speaking: true,
      ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true },
    }).filter((s): s is PlannedTask => s.kind === 'task' && s.task.template === TEMPLATE.RECORDING);
    expect(steps).toHaveLength(1);
    expect(steps[0].task.clientPayload.meaningCue).toBeUndefined();
  });

  it('a new word without a pronunciation is still learnable', () => {
    const silent = { ...snapshot('borrow'), pronunciations: [] };
    const steps = buildPlan({
      mode: SESSION_MODE.DAILY, newTargets: [silent], reviewTargets: [], pool, curated: [], proficiency: null, rng: () => 0.5, speaking: true,
      ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true },
    });
    expect(steps.filter((s) => s.kind === 'learn')).toHaveLength(1);
    expect(steps.some((s) => s.kind === 'task' && s.task.template === TEMPLATE.RECORDING)).toBe(false);
  });
});

describe('New learning kinds', () => {
  const learn = (input: Partial<PlanInput>) => buildPlan({
    mode: SESSION_MODE.DAILY, newTargets: [], reviewTargets: [], pool, curated: [], proficiency: null, rng: () => 0.5,
    ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true },
    ...input,
  });

  it('finishes every new word before the first expansion card, whatever the order of the targets', () => {
    for (let seed = 1; seed < 20; seed += 1) {
      let state = seed;
      const rng = () => ((state = (state * 16807) % 2147483647) / 2147483647);
      const steps = learn({
        newTargets: [snapshot('gather'), snapshot('borrow'), snapshot('choose')],
        expansions: new Map([['m-gather', ['tụ tập']]]), knownCheck: true, rng,
      });
      const kinds = steps.map((s) => s.newItemKind);
      expect(kinds.lastIndexOf(NEW_ITEM_KIND.NEW_WORD)).toBeLessThan(kinds.indexOf(NEW_ITEM_KIND.EXPANSION));
    }
  });

  it('tags each learn step and its tasks, and shows an expansion what the learner already knows', () => {
    const steps = learn({ newTargets: [snapshot('borrow'), snapshot('gather')], expansions: new Map([['m-gather', ['tụ tập']]]), knownCheck: true });
    const learns = steps.filter((s): s is PlannedLearn => s.kind === 'learn');
    expect(learns.map((s) => [s.meaningId, s.newItemKind])).toEqual([['m-borrow', NEW_ITEM_KIND.NEW_WORD], ['m-gather', NEW_ITEM_KIND.EXPANSION]]);
    expect(learns[0].card).toMatchObject({ newItemKind: NEW_ITEM_KIND.NEW_WORD });
    expect(learns[0].card).not.toHaveProperty('knownMeanings');
    expect(learns[1].card).toMatchObject({ newItemKind: NEW_ITEM_KIND.EXPANSION, knownMeanings: ['tụ tập'] });
    for (const task of steps.filter((s): s is PlannedTask => s.kind === 'task')) {
      const kind = task.task.targets.some((t) => t.meaningId === 'm-gather' || t.pronunciationId === 'p-gather') ? NEW_ITEM_KIND.EXPANSION : NEW_ITEM_KIND.NEW_WORD;
      expect(task.newItemKind).toBe(kind);
    }
  });

  it('puts the syllables on the card only when the Word has them', () => {
    const steps = learn({ newTargets: [snapshot('borrow'), snapshot('gather')], syllables: new Map([['m-borrow', ['bor', 'row']]]) });
    const learns = steps.filter((s): s is PlannedLearn => s.kind === 'learn');
    expect(learns[0].card).toMatchObject({ word: 'borrow', syllables: ['bor', 'row'] });
    expect(learns[1].card).not.toHaveProperty('syllables');
  });

  it('a select offers the session\'s shown Meanings as wrong options, never the next step\'s answer', () => {
    const batch = ['gather', 'borrow', 'choose'];
    for (let seed = 1; seed < 30; seed += 1) {
      let state = seed;
      const rng = () => ((state = (state * 16807) % 2147483647) / 2147483647);
      const steps = learn({ newTargets: batch.map(snapshot), rng });
      steps.forEach((step, index) => {
        if (step.kind !== 'task' || step.task.template !== TEMPLATE.SELECT) return;
        const target = step.task.targets[0].meaningId!.slice(2);
        const options = (step.task.clientPayload.options as { text: string }[]).map((o) => o.text);
        const next = steps[index + 1];
        const nextLemma = next?.kind === 'task' ? next.task.targets[0].meaningId?.slice(2) : undefined;
        const expected = batch.filter((w) => w !== target && w !== nextLemma);
        const asOption = (w: string) => (options.includes(w) || options.includes(`nghĩa ${w}`));
        expect(expected.every(asOption)).toBe(true);
        if (nextLemma && nextLemma !== target) expect(asOption(nextLemma)).toBe(false);
      });
      const recalls = steps.filter((s): s is PlannedTask => s.kind === 'task' && s.task.serverEvaluation.isFirstRecall === true);
      expect(recalls.every((s) => !s.task.serverEvaluation.isPrimed)).toBe(true);
    }
  });

  it('a match never pairs two Meanings of one Word', () => {
    const sense = (id: string): MeaningSnapshot => ({ ...snapshot('bank'), meaningId: `m-${id}`, meaningText: `nghĩa ${id}` });
    for (let seed = 0; seed < 20; seed += 1) {
      let state = seed + 1;
      const rng = () => ((state = (state * 16807) % 2147483647) / 2147483647);
      const steps = buildPlan({
        mode: SESSION_MODE.RANDOM_PRACTICE, newTargets: [], reviewTargets: [sense('a'), sense('b'), snapshot('clarify'), snapshot('notice')],
        pool, curated: [], proficiency: null, rng, ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true },
      }).filter((s): s is PlannedTask => s.kind === 'task' && s.task.template === TEMPLATE.MATCH);
      for (const { task } of steps) expect(task.targets.filter((t) => t.meaningId === 'm-a' || t.meaningId === 'm-b').length).toBeLessThanOrEqual(1);
    }
  });
});

describe('priming', () => {
  const seeded = (seed: number) => {
    let state = (seed + 1) * 7_919_993;
    return () => ((state = (state * 16807) % 2147483647) / 2147483647);
  };
  const recalls = (lemma: string, others: string[]) => Array.from({ length: 40 }, (_, seed) => recallSteps(lemma, others, seeded(seed))).flat();
  const recallSteps = (lemma: string, others: string[], rng: () => number) => {
    const steps = buildPlan({
      mode: SESSION_MODE.DAILY, newTargets: [], reviewTargets: [lemma, ...others].map(snapshot), pool, curated: [], proficiency: null, rng,
      ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: true, allowPlaceholderAudio: true },
    }) as PlannedTask[];
    return steps.filter((s, i) => i > 0 && s.task.targets[0].meaningId === `m-${lemma}` && s.task.serverEvaluation.intent === ASSESSMENT_INTENT.MEANING_RECALL);
  };

  it.each(['text', 'type', 'question', 'audio', 'on', 'select'])('does not read "%s" out of field names, enum values or URLs', (lemma) => {
    const found = recalls(lemma, ['clarify', 'borrow']);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((s) => s.task.serverEvaluation.isPrimed)).toEqual([]);
  });

  it('still catches an answer the previous task showed as a word', () => {
    const shown = { ...snapshot('clarify'), meaningText: 'to borrow, then give back' };
    const steps = Array.from({ length: 60 }, (_, seed) => buildPlan({
      mode: SESSION_MODE.DAILY, newTargets: [], reviewTargets: [shown, snapshot('borrow')], pool: [], curated: [], proficiency: null, rng: seeded(seed),
      ctx: { locale: 'vi-VN', accent: 'en-US', audioPlayback: false, allowPlaceholderAudio: true },
    }) as PlannedTask[]).filter((s) => s.length === 2 && s[1].task.targets[0].meaningId === 'm-borrow');
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.every((s) => s[1].task.serverEvaluation.isPrimed)).toBe(true);
  });
});
