import { EVIDENCE_CLASS, SESSION_SIZE_MODE, TEMPLATE, type EvidenceClass, type SessionSizeMode } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';

const { reviewShareMax, minNewWordsAuto, maxNewWordsAuto, secondsPerStep: S } = POLICY.sessionBudget;
const { classPickWeight, dailySpeakingCap } = POLICY.review;
const { recallTypingWeight } = POLICY.newLearning;

// The template a Daily review task of each evidence class mostly is (plan-builder dailyCandidates).
const CLASS_SECONDS: Record<EvidenceClass, number> = {
  [EVIDENCE_CLASS.RECOGNIZE]: S[TEMPLATE.SELECT],
  [EVIDENCE_CLASS.RECOGNIZE_CONTEXT]: S[TEMPLATE.CLOZE_SELECT],
  [EVIDENCE_CLASS.RECALL_ASSEMBLED]: S[TEMPLATE.FLY_REORDER],
  [EVIDENCE_CLASS.RECALL_PRODUCE]: S[TEMPLATE.TYPING],
};
const weights = Object.entries(classPickWeight) as [EvidenceClass, number][];
/** One due word in Daily: a single task, picked by evidence-class weight. */
export const REVIEW_TASK_SECONDS = weights.reduce((sum, [cls, w]) => sum + w * CLASS_SECONDS[cls], 0) / weights.reduce((sum, [, w]) => sum + w, 0);
/** One new word or expansion: learn card, gloss, reverse gloss, typing|fly recall, gloss (interleave planBatch). */
const NEW_ITEM_SECONDS = S.learnCard + 3 * S[TEMPLATE.SELECT] + recallTypingWeight * S[TEMPLATE.TYPING] + (1 - recallTypingWeight) * S[TEMPLATE.FLY_REORDER];

export const newItemSeconds = (speaking: boolean) => NEW_ITEM_SECONDS + (speaking ? S[TEMPLATE.RECORDING] : 0);
/** With speaking on, the first `dailySpeakingCap` due words also get a recording. */
export const reviewSeconds = (count: number, speaking: boolean) =>
  count * REVIEW_TASK_SECONDS + (speaking ? Math.min(count, dailySpeakingCap) * S[TEMPLATE.RECORDING] : 0);

export interface SessionContent { reviews: number; newWords: number; expansions: number }

export function estimateSeconds({ reviews, newWords, expansions }: SessionContent, speaking: boolean) {
  return reviewSeconds(reviews, speaking) + (newWords + expansions) * newItemSeconds(speaking);
}

/** Rounded for "≈ N phút"; 0 only for an empty session. */
export function estimateMinutes(content: SessionContent, speaking: boolean) {
  const seconds = estimateSeconds(content, speaking);
  return seconds === 0 ? 0 : Math.max(1, Math.round(seconds / 60));
}

export interface SessionBudgetInput {
  minutes: number;
  /** Due words the session could review (B). */
  dueAvailable: number;
  /** New words scope and own words still hold (R + C). */
  newWordsAvailable: number;
  /** Expansions: the learner's toggle, at most `max`, and `available` when the caller knows it. */
  expansions: { enabled: boolean; max: number; available?: number };
  speaking: boolean;
  /** The learner's reviewsPerSession: an upper bound in auto mode. */
  reviewCap: number | null;
}

export interface SessionBudget extends SessionContent { estimatedSeconds: number }

function fitReviews(seconds: number, limit: number, speaking: boolean) {
  let count = 0;
  while (count < limit && reviewSeconds(count + 1, speaking) <= seconds) count += 1;
  return count;
}

/**
 * Splits a session length: reviews first, within `reviewShareMax` while new learning remains; at least
 * `minNewWordsAuto` new words; then expansions; leftover time to more new words, then back to reviews.
 */
export function sessionBudget(input: SessionBudgetInput): SessionBudget {
  const { speaking } = input;
  const total = input.minutes * 60;
  const item = newItemSeconds(speaking);
  const reviewLimit = Math.max(0, Math.min(input.dueAvailable, input.reviewCap ?? POLICY.session.reviewsPerSession.max));
  const newLimit = Math.max(0, Math.min(input.newWordsAvailable, maxNewWordsAuto));
  const expansionLimit = input.expansions.enabled ? Math.max(0, Math.min(input.expansions.max, input.expansions.available ?? Infinity)) : 0;
  const guaranteed = Math.min(newLimit, minNewWordsAuto);

  const learning = newLimit + expansionLimit > 0;
  const reviewShare = learning ? Math.min(total * reviewShareMax, total - guaranteed * item) : total;
  let reviews = fitReviews(reviewShare, reviewLimit, speaking);
  let left = total - reviewSeconds(reviews, speaking) - guaranteed * item;
  const fit = (limit: number) => Math.max(0, Math.min(limit, Math.floor(left / item)));
  const expansions = fit(expansionLimit);
  left -= expansions * item;
  const newWords = guaranteed + fit(newLimit - guaranteed);
  // Once new learning runs out, its unused time goes back to reviews.
  if (newWords === newLimit && expansions === expansionLimit) {
    reviews = Math.max(reviews, fitReviews(total - (newWords + expansions) * item, reviewLimit, speaking));
  }
  const content = { reviews, newWords, expansions };
  return { ...content, estimatedSeconds: estimateSeconds(content, speaking) };
}

export interface SizingSettings {
  dailyNewWordGoal: number | null;
  sessionMinutes: number | null;
  reviewsPerSession: number | null;
  dailySpeaking: boolean;
  expandKnownWords: boolean;
}

export interface DailyCounts { backlog: number; remaining: number; pendingCustom: number }

export const sizeMode = (settings: Pick<SizingSettings, 'sessionMinutes'>): SessionSizeMode =>
  (settings.sessionMinutes === null ? SESSION_SIZE_MODE.FIXED : SESSION_SIZE_MODE.AUTO);

/** Auto mode: the budget, plus the goal and review cap the fixed-mode code paths read. */
export function autoSizing(settings: SizingSettings & { sessionMinutes: number }, counts: DailyCounts, speaking: boolean) {
  const budget = sessionBudget({
    minutes: settings.sessionMinutes,
    dueAvailable: counts.backlog,
    newWordsAvailable: counts.remaining + counts.pendingCustom,
    expansions: { enabled: settings.expandKnownWords, max: POLICY.wordProgress.maxExpansionsPerSession },
    speaking,
    reviewCap: settings.reviewsPerSession,
  });
  // An exhausted scope still asks for new words, so the plan reports scope_exhausted instead of "all issued".
  return { budget, goal: budget.newWords || minNewWordsAuto, reviewsPerSession: budget.reviews };
}

export type Sized<S> = Omit<S, 'dailyNewWordGoal'> & { dailyNewWordGoal: number; sessionBudget: SessionBudget | null };

type LearnerLike = {
  settings: SizingSettings & { autoBalanceNewWords: boolean; override: unknown };
  budget: DailyCounts | null;
};

/** Planner hook: in auto mode Daily reads the budget as its goal and review cap; override and auto-balance are fixed-mode only. */
export function withSessionBudget<L extends LearnerLike>(learner: L, microphone: boolean) {
  type Result = Omit<L, 'settings'> & { settings: Sized<L['settings']> };
  const { settings } = learner;
  if (settings.sessionMinutes === null) return { ...learner, settings: { ...settings, sessionBudget: null } } as Result;
  // Outside Daily nothing reads the goal.
  if (!learner.budget) return { ...learner, settings: { ...settings, dailyNewWordGoal: 0, sessionBudget: null } } as Result;
  const sized = autoSizing({ ...settings, sessionMinutes: settings.sessionMinutes }, learner.budget, settings.dailySpeaking && microphone);
  return {
    ...learner,
    settings: {
      ...settings, dailyNewWordGoal: sized.goal, reviewsPerSession: sized.reviewsPerSession,
      autoBalanceNewWords: false, override: null, sessionBudget: sized.budget,
    },
  } as Result;
}

type LearnHomeLike = SizingSettings & {
  dueCount: number; remainingNewWords: number; pendingCustomWords: number;
  autoBalanceNewWords: boolean; overrideValue: number | null; overrideMode: unknown; overrideUntil: unknown;
};

/** Learn-home hook, same rule as the planner; speaking follows the setting since the device is unknown. */
export function withSessionBudgetRow<R extends LearnHomeLike>(row: R): Sized<R> {
  if (row.sessionMinutes === null) return { ...row, sessionBudget: null } as Sized<R>;
  // Words, as the planner counts them.
  const counts = { backlog: row.dueCount, remaining: row.remainingNewWords, pendingCustom: row.pendingCustomWords };
  const sized = autoSizing({ ...row, sessionMinutes: row.sessionMinutes }, counts, row.dailySpeaking);
  return {
    ...row, dailyNewWordGoal: sized.goal, reviewsPerSession: sized.reviewsPerSession,
    autoBalanceNewWords: false, overrideValue: null, overrideMode: null, overrideUntil: null, sessionBudget: sized.budget,
  } as Sized<R>;
}
