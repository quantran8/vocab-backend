import { ASSESSMENT_INTENT, NEW_ITEM_KIND, NewItemKind, PROMPT_TYPE, PromptType, SESSION_MODE, SessionMode, TASK_PHASE, TaskPhase, TEMPLATE, VARIANT } from '../../../common/constants/domain';
import { newId } from '../../../common/ids';
import { POLICY } from '../../../config/policy';
import { normalizeAnswer, splitGraphemes } from '../../practice-evaluator/normalizer';
import { CuratedItem, intentOf, isContextEligible, isContextualVariant, resolveCurated, SEMANTIC_INTENTS } from '../../practice-resolver/curated';
import {
  buildFlyReorder, buildMatch, buildRecording, buildSelectGloss, buildSelectReverse, buildTranscription, buildTypingRecall,
  playablePronunciation, pronunciationFor,
} from '../../practice-resolver/generated';
import { DistractorView, MeaningSnapshot, ResolveContext, ResolvedTask } from '../../practice-resolver/task.types';
import { evidenceClassOf } from '../../memory-srs/evidence-weight';
import { spokenForm } from '../../speaking/speaking-progress';
import { pickWeighted, planNewMeanings, Rng, shuffle, TaskSlot } from './interleave';

export interface PlanInput {
  mode: SessionMode;
  newTargets: MeaningSnapshot[];
  // New targets that are expansions, with the Word's Meanings the learner already knows; the rest are new words.
  expansions?: Map<string, string[]>;
  // The written word's syllables per new Meaning, for the card's intro motion; absent when the Word has no data.
  syllables?: Map<string, string[]>;
  reviewTargets: MeaningSnapshot[];
  pool: DistractorView[];
  curated: CuratedItem[];
  proficiency: string | null;
  // Topic collections: a context sentence is capped by the target Meaning's level instead of `proficiency`.
  contextByMeaning?: boolean;
  // Daily: put an optional recall before each Learn card ("I know this").
  knownCheck?: boolean;
  // Daily: the learner opted in to recordings; they train speaking only and never move memory.
  speaking?: boolean;
  // Daily: which due words get a recording first, lowest first (missed last time leads).
  speakingOrder?: Map<string, number>;
  // Daily: FSRS stability in days per due Meaning; a stable one is asked mostly as recall.
  reviewStability?: Map<string, number>;
  ctx: ResolveContext;
  rng: Rng;
}

export interface PlannedLearn {
  kind: 'learn';
  id: string;
  ordinal: number;
  meaningId: string;
  newItemKind: NewItemKind;
  card: Record<string, unknown>;
  firstRecallTaskId: string;
  knownCheckTaskId?: string;
  /** New-practice tasks that test only this Meaning; a learner who passed the known check may skip them. */
  skippableTaskIds?: string[];
}

export interface PlannedTask {
  kind: 'task';
  id: string;
  ordinal: number;
  phase: TaskPhase;
  task: ResolvedTask;
  /** New learning only: the kind of the one Meaning the task is about. */
  newItemKind?: NewItemKind;
}

export type PlannedStep = PlannedLearn | PlannedTask;

const PHASE_BY_MODE: Record<SessionMode, TaskPhase> = {
  [SESSION_MODE.DAILY]: TASK_PHASE.DUE_REVIEW,
  [SESSION_MODE.CHECKPOINT_CHALLENGE]: TASK_PHASE.CHECKPOINT_CHALLENGE,
  [SESSION_MODE.RANDOM_PRACTICE]: TASK_PHASE.RANDOM_PRACTICE,
  [SESSION_MODE.WEAK_WORDS_PRACTICE]: TASK_PHASE.WEAK_WORDS_PRACTICE,
  [SESSION_MODE.SPEAKING_PRACTICE]: TASK_PHASE.SPEAKING_PRACTICE,
};

const { semanticWeight, skillWeight, skillBonusChance, audioChance, matchChance, classPickWeight, dailySpeakingCap, stableReview } = POLICY.review;

function buildCard(target: MeaningSnapshot, ctx: ResolveContext) {
  const pronunciation = pronunciationFor(target, ctx.accent);
  const playable = playablePronunciation(target, ctx);
  return {
    wordId: target.wordId,
    meaningId: target.meaningId,
    word: target.lemma,
    partOfSpeech: target.partOfSpeech,
    meaning: target.meaningText,
    definition: target.definitionText,
    ipa: pronunciation?.ipa,
    ...(playable && { audio: { url: playable.audioUrl, locale: playable.accentLocale } }),
    examples: target.examples.map(({ text, translation }) => ({ text, translation })),
  };
}

const curatedFor = (input: PlanInput, target: MeaningSnapshot) => {
  const pronunciationIds = new Set(target.pronunciations.map((p) => p.id));
  return input.curated.filter(
    (item) =>
      isContextEligible(item.contextCefrLevel, input.contextByMeaning ? target.cefrLevel : input.proficiency, isContextualVariant(item.variant)) &&
      item.targets.some((t) => t.meaningId === target.meaningId || (t.pronunciationId && pronunciationIds.has(t.pronunciationId))),
  );
};

const curatedTasks = (input: PlanInput, target: MeaningSnapshot, semantic: boolean) =>
  curatedFor(input, target)
    .filter((item) => SEMANTIC_INTENTS.includes(intentOf(item.variant)!) === semantic)
    .flatMap((item) => [resolveCurated(item, PROMPT_TYPE.TEXT, input.ctx), resolveCurated(item, PROMPT_TYPE.AUDIO, input.ctx)])
    .map((task) => (task?.template === TEMPLATE.RECORDING ? withIpa(task, target, input.ctx) : task));

// The learner reads by this IPA: one spelling can have two sounds (bass /bæs/, /beɪs/).
function withIpa(task: ResolvedTask, target: MeaningSnapshot, ctx: ResolveContext): ResolvedTask {
  const ipa = pronunciationFor(target, ctx.accent)?.ipa?.trim();
  return ipa ? { ...task, clientPayload: { ...task.clientPayload, ipa } } : task;
}

const weighted = (tasks: (ResolvedTask | null)[], weight: number) =>
  tasks.filter((task): task is ResolvedTask => task !== null).map((value) => ({ value, weight }));

function semanticCandidates(target: MeaningSnapshot, input: PlanInput) {
  const { pool, ctx, rng } = input;
  return weighted(
    [
      buildSelectGloss(target, pool, PROMPT_TYPE.TEXT, ctx, rng),
      buildSelectGloss(target, pool, PROMPT_TYPE.AUDIO, ctx, rng),
      buildTypingRecall(target, ctx),
      buildFlyReorder(target, ctx, rng),
      ...curatedTasks(input, target, true),
    ],
    semanticWeight,
  );
}

/** Daily: one meaning task per due word, weighted by evidence class. */
function dailyCandidates(target: MeaningSnapshot, input: PlanInput) {
  const stable = (input.reviewStability?.get(target.meaningId) ?? 0) >= stableReview.minStabilityDays;
  const weights = stable ? stableReview.classPickWeight : classPickWeight;
  return semanticCandidates(target, input).flatMap(({ value }) => {
    const cls = evidenceClassOf(value.variant);
    return cls ? [{ value, weight: weights[cls] }] : [];
  });
}

const recallOnly = <T extends { value: ResolvedTask }>(candidates: T[]) =>
  candidates.filter(({ value }) => value.serverEvaluation.intent === ASSESSMENT_INTENT.MEANING_RECALL);

function skillCandidates(target: MeaningSnapshot, input: PlanInput) {
  const { ctx } = input;
  return weighted(
    [
      buildRecording(target, ctx, { meaningCue: true }),
      buildTranscription(target, ctx),
      ...curatedTasks(input, target, false),
    ],
    skillWeight,
  );
}

const pickModality = (rng: Rng): PromptType => (rng() < audioChance ? PROMPT_TYPE.AUDIO : PROMPT_TYPE.TEXT);

function reviewTasks(input: PlanInput): ResolvedTask[] {
  const { mode, reviewTargets, rng, ctx } = input;
  // Weakest first, as the planner ordered them.
  if (mode === SESSION_MODE.SPEAKING_PRACTICE) return reviewTargets.flatMap((target) => buildRecording(target, ctx, { meaningCue: true }) ?? []);
  const tasks: ResolvedTask[] = [];
  for (const target of reviewTargets) {
    if (mode === SESSION_MODE.DAILY) {
      const task = pickWeighted(dailyCandidates(target, input), rng);
      if (task) tasks.push(task);
      continue;
    }
    const semantic = semanticCandidates(target, input);
    const primary = pickWeighted(mode === SESSION_MODE.CHECKPOINT_CHALLENGE ? recallOnly(semantic) : semantic, rng);
    if (!primary) continue;
    tasks.push(primary);
    if (rng() >= skillBonusChance) continue;
    const bonus = pickWeighted(skillCandidates(target, input), rng);
    if (bonus) tasks.push(bonus);
  }
  if (mode !== SESSION_MODE.DAILY && mode !== SESSION_MODE.CHECKPOINT_CHALLENGE && rng() < matchChance) {
    // One Meaning per Word: two pairs with the same lemma would each fit both glosses.
    const words = new Set<string>();
    const distinct = shuffle(reviewTargets, rng).filter((t) => !words.has(t.wordId) && words.add(t.wordId));
    const match = buildMatch(distinct.slice(0, POLICY.newLearning.matchPairCount), ctx, rng);
    if (match) tasks.push(match);
  }
  return shuffle(tasks, rng);
}

// Each recording goes after its word's meaning task: it shows the word, so it would prime a recall.
// One recording per spoken form: meanings that share it would ask the same thing twice.
function withRecordings(tasks: ResolvedTask[], input: PlanInput) {
  const { reviewTargets, ctx, rng, speakingOrder } = input;
  const order = (target: MeaningSnapshot) => speakingOrder?.get(target.meaningId) ?? Number.MAX_SAFE_INTEGER;
  const forms = new Set<string>();
  const recordings = [...reviewTargets]
    .sort((a, b) => order(a) - order(b))
    .flatMap((target) => {
      const pronunciation = pronunciationFor(target, ctx.accent);
      const form = pronunciation && spokenForm(target.lemma, pronunciation.ipa);
      if (!form || forms.has(form)) return [];
      const recording = buildRecording(target, ctx, { meaningCue: true });
      if (!recording) return [];
      forms.add(form);
      return [{ meaningId: target.meaningId, recording }];
    })
    .slice(0, dailySpeakingCap);
  const result = [...tasks];
  for (const { meaningId, recording } of recordings) {
    const after = result.findIndex((task) => task.targets.some((t) => t.meaningId === meaningId));
    result.splice(after + 1 + Math.floor(rng() * (result.length - after)), 0, recording);
  }
  return result;
}

// Falls back to text when the word has no playable audio.
function buildGloss(target: MeaningSnapshot, { pool, ctx, rng }: PlanInput, prompt: PromptType = pickModality(rng), seen: DistractorView[] = []) {
  return (
    buildSelectGloss(target, pool, prompt, ctx, rng, seen) ?? buildSelectGloss(target, pool, PROMPT_TYPE.TEXT, ctx, rng, seen)
  );
}

function buildNewSlot(slot: TaskSlot, target: MeaningSnapshot, input: PlanInput, seen: DistractorView[]) {
  const { pool, ctx, rng } = input;
  if (slot.template === TEMPLATE.RECORDING) {
    // The Learn card just showed the word, so a meaning cue would test nothing.
    return buildRecording(target, ctx, { meaningCue: false });
  }
  if (slot.isFirstRecall) {
    const fly = slot.template === TEMPLATE.FLY_REORDER ? buildFlyReorder(target, ctx, rng) : null;
    return fly ?? buildTypingRecall(target, ctx);
  }
  return slot.variant === VARIANT.REVERSE_GLOSS
    ? buildSelectReverse(target, pool, ctx, rng, seen)
    : buildGloss(target, input, slot.prompt, seen);
}

// C29/C30: a Meaning lacking any mandatory group is dropped before issue. Recording is optional, so it is not one.
const canLearn = (target: MeaningSnapshot, { pool, ctx, rng }: PlanInput) =>
  Boolean(
    buildSelectGloss(target, pool, PROMPT_TYPE.TEXT, ctx, rng) &&
      buildSelectReverse(target, pool, ctx, rng) &&
      buildTypingRecall(target, ctx),
  );

// Fields that are not content: UI copy, enum values, ids and URLs would match answers like "text", "type" or "audio".
const NOT_CONTENT = new Set(['evaluation', 'template', 'variant', 'question', 'type', 'audio', 'assessment', 'ipa', 'tiles']);
const NOT_WORD = /[^\p{L}\p{N}']+/gu;
const asWords = (text: string) => ` ${normalizeAnswer(text).replace(/[‘’]/g, "'").replace(NOT_WORD, ' ').trim()} `;

const contentTexts = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(contentTexts);
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) => (NOT_CONTENT.has(key) ? [] : contentTexts(inner)));
};

const previousShowsAnswer = (step: PlannedStep, answers: string[]) =>
  step.kind === 'task'
    ? answers.some((a) => contentTexts(step.task.clientPayload).some((text) => asWords(text).includes(asWords(a))))
    : answers.some((a) => normalizeAnswer(String(step.card.word)) === normalizeAnswer(a));

function markPriming(steps: PlannedStep[]) {
  steps.forEach((step, index) => {
    if (step.kind !== 'task' || step.task.serverEvaluation.intent !== ASSESSMENT_INTENT.MEANING_RECALL) return;
    const window = steps.slice(Math.max(0, index - POLICY.priming.windowTasks), index);
    step.task.serverEvaluation.isPrimed = window.some((previous) => previousShowsAnswer(previous, step.task.serverEvaluation.answerTexts));
  });
}

export function buildPlan(input: PlanInput): PlannedStep[] {
  const steps: PlannedStep[] = [];
  const addTask = (task: ResolvedTask, phase: TaskPhase, newItemKind?: NewItemKind) => {
    const planned: PlannedTask = { kind: 'task', id: newId(), ordinal: steps.length, phase, task, ...(newItemKind && { newItemKind }) };
    steps.push(planned);
    return planned;
  };

  const review = reviewTasks(input);
  const speaking = input.mode === SESSION_MODE.DAILY && input.speaking === true;
  for (const task of speaking ? withRecordings(review, input) : review) addTask(task, PHASE_BY_MODE[input.mode]);

  const learnable = input.newTargets.filter((target) => canLearn(target, input));
  // Batched apart, so the app can open each part with its own screen (docs/FRONTEND_FLOW.md 5.2).
  const isExpansion = (target: MeaningSnapshot) => input.expansions?.has(target.meaningId) ?? false;
  // Meanings whose card was shown, as wrong options for later selects.
  const seen = new Map<string, DistractorView>();
  for (const targets of [learnable.filter((t) => !isExpansion(t)), learnable.filter(isExpansion)]) {
    const learnSteps = new Map<number, PlannedLearn>();
    const slots = planNewMeanings(targets.map((t) => splitGraphemes(t.lemma).length), input.rng, speaking);
    slots.forEach((slot, index) => {
      const target = targets[slot.meaningIndex];
      const known = input.expansions?.get(target.meaningId);
      const syllables = input.syllables?.get(target.meaningId);
      const newItemKind = known ? NEW_ITEM_KIND.EXPANSION : NEW_ITEM_KIND.NEW_WORD;
      if (slot.kind === 'learn') {
        // Placed right before the card, so nothing has shown the answer yet.
        const check = input.knownCheck ? buildTypingRecall(target, input.ctx) : null;
        const knownCheckTaskId = check ? addTask(check, TASK_PHASE.KNOWN_CHECK, newItemKind).id : undefined;
        const learn: PlannedLearn = {
          kind: 'learn', id: newId(), ordinal: steps.length, meaningId: target.meaningId, newItemKind,
          card: { ...buildCard(target, input.ctx), newItemKind, ...(syllables && { syllables }), ...(known && { knownMeanings: known }) }, firstRecallTaskId: '',
          ...(knownCheckTaskId && { knownCheckTaskId }),
        };
        steps.push(learn);
        learnSteps.set(slot.meaningIndex, learn);
        seen.set(target.meaningId, { wordId: target.wordId, lemma: target.lemma, meaningText: target.meaningText });
        return;
      }
      // An option showing the next steps' answer would prime them (markPriming).
      const upcoming = new Set(slots.slice(index + 1, index + 1 + POLICY.priming.windowTasks).map((s) => targets[s.meaningIndex].meaningId));
      const options = [...seen].filter(([meaningId]) => !upcoming.has(meaningId)).map(([, view]) => view);
      const built = buildNewSlot(slot, target, input, options);
      if (!built) return;
      const planned = addTask(built, TASK_PHASE.NEW_PRACTICE, newItemKind);
      if (slot.isFirstRecall) {
        planned.task.serverEvaluation.isFirstRecall = true;
        learnSteps.get(slot.meaningIndex)!.firstRecallTaskId = planned.id;
      }
    });
  }
  if (input.knownCheck) markSkippable(steps, learnable);
  markPriming(steps);
  return steps;
}

function markSkippable(steps: PlannedStep[], learnable: MeaningSnapshot[]) {
  const owners = new Map<string, Set<string>>();
  for (const target of learnable) {
    for (const id of [target.meaningId, ...target.pronunciations.map((p) => p.id)]) {
      owners.set(id, (owners.get(id) ?? new Set()).add(target.meaningId));
    }
  }
  const skippable = new Map<string, string[]>();
  for (const step of steps) {
    if (step.kind !== 'task' || step.phase !== TASK_PHASE.NEW_PRACTICE) continue;
    const meanings = new Set(step.task.targets.flatMap((t) => [...(owners.get(t.meaningId ?? t.pronunciationId ?? '') ?? [])]));
    // Only a task about one Meaning can go; a match pairs several and stays for the others.
    if (meanings.size !== 1) continue;
    const [meaningId] = meanings;
    skippable.set(meaningId, [...(skippable.get(meaningId) ?? []), step.id]);
  }
  for (const step of steps) {
    if (step.kind === 'learn' && step.knownCheckTaskId) step.skippableTaskIds = skippable.get(step.meaningId) ?? [];
  }
}
