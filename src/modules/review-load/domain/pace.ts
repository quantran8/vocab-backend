import {
  EVIDENCE_CLASS, MEMORY_SIGNAL, PACE_REASON, TASK_PHASE, TEMPLATE,
  type EvidenceClass, type MemorySignal, type PaceReason,
} from '../../../common/constants/domain';
import { DAYS_PER_WEEK, MS_PER_SECOND } from '../../../common/constants/time';
import { POLICY } from '../../../config/policy';

const P = POLICY.pace;
const { secondsPerStep: S, minNewItems } = POLICY.sessionBudget;
const { classPickWeight } = POLICY.review;
const { recallTypingShare } = POLICY.newLearning;

// The template a Daily review task of each evidence class mostly is (plan-builder dailyCandidates).
const CLASS_SECONDS: Record<EvidenceClass, number> = {
  [EVIDENCE_CLASS.RECOGNIZE]: S[TEMPLATE.SELECT],
  [EVIDENCE_CLASS.RECOGNIZE_CONTEXT]: S[TEMPLATE.CLOZE_SELECT],
  [EVIDENCE_CLASS.RECALL_ASSEMBLED]: S[TEMPLATE.FLY_REORDER],
  [EVIDENCE_CLASS.RECALL_PRODUCE]: S[TEMPLATE.TYPING],
};
const weights = Object.entries(classPickWeight) as [EvidenceClass, number][];
/** Starting pace for one due word in Daily: a single task, picked by evidence-class weight. */
export const PRIOR_REVIEW_SECONDS = weights.reduce((sum, [cls, w]) => sum + w * CLASS_SECONDS[cls], 0) / weights.reduce((sum, [, w]) => sum + w, 0);
/** Starting pace for one new item: learn card, gloss, reverse gloss, typing|fly recall, gloss (interleave planBatch). */
export const PRIOR_NEW_ITEM_SECONDS = S.learnCard + 3 * S[TEMPLATE.SELECT] + recallTypingShare * S[TEMPLATE.TYPING] + (1 - recallTypingShare) * S[TEMPLATE.FLY_REORDER];

/** Decayed sums kept in `user_learning_pace`; a count is a decayed number of samples, not an integer. */
export interface PaceSums {
  reviewMs: number; reviewCount: number;
  newMs: number; newCount: number;
  recallHits: number; recallAttempts: number;
}

export const EMPTY_PACE: PaceSums = { reviewMs: 0, reviewCount: 0, newMs: 0, newCount: 0, recallHits: 0, recallAttempts: 0 };

export interface PaceSampleInput {
  tasks: { phase: string; template: string; elapsedMs: (number | undefined)[] }[];
  learnSteps: number;
  issuedAt: Date;
  committedAt: Date;
  /** Signals of the Meanings reviewed, not those learned in the session. */
  reviewed: MemorySignal[];
}

const RECALLED = new Set<MemorySignal>([MEMORY_SIGNAL.UNAIDED_RECALL, MEMORY_SIGNAL.RECOGNITION_SUCCESS]);
const NEW_PHASES = new Set<string>([TASK_PHASE.NEW_PRACTICE, TASK_PHASE.KNOWN_CHECK]);

const taskMs = (elapsed: (number | undefined)[]) => {
  const known = elapsed.filter((ms): ms is number => ms !== undefined);
  return known.length ? Math.max(...known) : null;
};

/** One Daily's measurements (docs/adaptive-pacing.md §1). Times are dropped whole when any task lacks `elapsedMs`. */
export function paceSample(input: PaceSampleInput): PaceSums {
  const recall = { recallHits: input.reviewed.filter((s) => RECALLED.has(s)).length, recallAttempts: input.reviewed.length };
  const measured = input.tasks.map((t) => ({ ...t, ms: taskMs(t.elapsedMs) }));
  if (measured.some((t) => t.ms === null)) return { ...EMPTY_PACE, ...recall };

  // Recordings have their own estimate; their time is taken out of the wall time too.
  const recordingMs = measured.filter((t) => t.template === TEMPLATE.RECORDING).reduce((sum, t) => sum + t.ms!, 0);
  const timed = measured.filter((t) => t.template !== TEMPLATE.RECORDING);
  const active = timed.reduce((sum, t) => sum + t.ms!, 0);
  const units = timed.length + input.learnSteps * P.cardTransitionUnits;
  const wall = input.committedAt.getTime() - input.issuedAt.getTime() - recordingMs;
  const plausible = active > 0 && units > 0 && wall >= active && wall <= active * P.plausibleWall.factor + P.plausibleWall.slackSeconds * MS_PER_SECOND;
  const gap = plausible ? (wall - active) / units : P.transitionSecondsPrior * MS_PER_SECOND;

  const reviews = timed.filter((t) => t.phase === TASK_PHASE.DUE_REVIEW);
  const learning = timed.filter((t) => NEW_PHASES.has(t.phase));
  const sum = (tasks: typeof timed) => tasks.reduce((total, t) => total + t.ms!, 0);
  const hasNew = input.learnSteps > 0;
  return {
    reviewMs: sum(reviews) + reviews.length * gap,
    reviewCount: reviews.length,
    newMs: hasNew ? sum(learning) + (learning.length + input.learnSteps * P.cardTransitionUnits) * gap : 0,
    newCount: input.learnSteps,
    ...recall,
  };
}

/** Folds a sample into the stored sums; a pair without new samples keeps its old value, undecayed. */
export function addSample(stored: PaceSums, sample: PaceSums): PaceSums {
  const fold = (sum: number, count: number, addSum: number, addCount: number) =>
    (addCount > 0 ? [sum * P.decay + addSum, count * P.decay + addCount] : [sum, count]);
  const [reviewMs, reviewCount] = fold(stored.reviewMs, stored.reviewCount, sample.reviewMs, sample.reviewCount);
  const [newMs, newCount] = fold(stored.newMs, stored.newCount, sample.newMs, sample.newCount);
  const [recallHits, recallAttempts] = fold(stored.recallHits, stored.recallAttempts, sample.recallHits, sample.recallAttempts);
  return { reviewMs, reviewCount, newMs, newCount, recallHits, recallAttempts };
}

export interface StoredPace extends PaceSums {
  loadFactor: number;
  reviewsPerNewWord: number | null;
  newWordsMeasured: number;
}

export interface PaceInputs {
  stored: StoredPace | null;
  /** Committed Dailies in the last `attendanceDays`, and the days since the first of them (capped at the window). */
  attendance: { sessions: number; historyDays: number };
  weeklySessionGoal: number;
}

export interface PaceProfile {
  reviewSeconds: number;
  newItemSeconds: number;
  recallRate: number;
  reviewsPerNewWord: number;
  sessionsPerWeek: number;
  loadFactor: number;
}

const blend = (prior: number, priorWeight: number, sum: number, count: number) => (prior * priorWeight + sum) / (priorWeight + count);

/** Each measure is the starting value until the learner's own samples outweigh it (docs/adaptive-pacing.md §2). */
export function paceProfile({ stored, attendance, weeklySessionGoal }: PaceInputs): PaceProfile {
  const s = stored ?? { ...EMPTY_PACE, loadFactor: 1, reviewsPerNewWord: null, newWordsMeasured: 0 };
  const w = P.priorWeight;
  const weeks = Math.min(attendance.historyDays, P.attendanceDays) / DAYS_PER_WEEK;
  const observedPerWeek = weeks > 0 ? attendance.sessions / weeks : 0;
  return {
    reviewSeconds: blend(PRIOR_REVIEW_SECONDS, w.reviewTasks, s.reviewMs / MS_PER_SECOND, s.reviewCount),
    newItemSeconds: blend(PRIOR_NEW_ITEM_SECONDS, w.newItems, s.newMs / MS_PER_SECOND, s.newCount),
    recallRate: blend(POLICY.fsrs.desiredRetention, w.recallAttempts, s.recallHits, s.recallAttempts),
    reviewsPerNewWord: blend(P.prior.reviewsPerNewWord, w.newWordsMeasured, (s.reviewsPerNewWord ?? 0) * s.newWordsMeasured, s.newWordsMeasured),
    sessionsPerWeek: blend(weeklySessionGoal, w.attendanceWeeks, observedPerWeek * weeks, weeks),
    loadFactor: s.loadFactor,
  };
}

export interface PaceVerdict { newItems: number; reason: PaceReason }

/**
 * New items one session can add without piling up reviews (docs/adaptive-pacing.md §3). `capacity` is the reviews
 * one session holds, `backlog` the words due now, `upcoming` those due within `upcomingDays`.
 */
export function sustainableNewItems(pace: PaceProfile, load: { capacity: number; backlog: number; upcoming: number }): PaceVerdict {
  if (load.backlog > load.capacity) return { newItems: minNewItems, reason: PACE_REASON.CATCHING_UP };
  const arrivals = load.upcoming * (DAYS_PER_WEEK / P.upcomingDays) / Math.max(pace.sessionsPerWeek, 1 / DAYS_PER_WEEK);
  const room = Math.max(0, load.capacity - arrivals) / pace.reviewsPerNewWord;
  const recallFactor = Math.min(1, Math.max(P.minRecallFactor, 1 - (P.recallTarget - pace.recallRate) * P.recallSensitivity));
  const newItems = Math.max(minNewItems, Math.floor(room * recallFactor));
  const slowed = recallFactor < 1 && Math.floor(room) > newItems;
  return { newItems, reason: slowed ? PACE_REASON.RECALL_BELOW_TARGET : PACE_REASON.STEADY };
}
