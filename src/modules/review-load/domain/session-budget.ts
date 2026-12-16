import { SESSION_SIZE_MODE, TEMPLATE, type SessionSizeMode } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { reviewsPerSession } from './review-load';
import { paceProfile, sustainableNewItems, type PaceInputs, type PaceProfile, type PaceVerdict } from './pace';

const { reviewShareMax, minNewItems, maxNewWordsAuto, secondsPerStep: S } = POLICY.sessionBudget;
const { dailySpeakingCap } = POLICY.review;

export const newItemSeconds = (pace: PaceProfile, speaking: boolean) => pace.newItemSeconds + (speaking ? S[TEMPLATE.RECORDING] : 0);
/** With speaking on, the first `dailySpeakingCap` due words also get a recording. */
export const reviewSeconds = (pace: PaceProfile, count: number, speaking: boolean) =>
  count * pace.reviewSeconds + (speaking ? Math.min(count, dailySpeakingCap) * S[TEMPLATE.RECORDING] : 0);

export interface SessionContent { reviews: number; newWords: number; expansions: number }

export function estimateSeconds(pace: PaceProfile, { reviews, newWords, expansions }: SessionContent, speaking: boolean) {
  return reviewSeconds(pace, reviews, speaking) + (newWords + expansions) * newItemSeconds(pace, speaking);
}

/** Rounded for "≈ N phút"; 0 only for an empty session. */
export function estimateMinutes(pace: PaceProfile, content: SessionContent, speaking: boolean) {
  const seconds = estimateSeconds(pace, content, speaking);
  return seconds === 0 ? 0 : Math.max(1, Math.round(seconds / 60));
}

export interface SessionBudgetInput {
  minutes: number;
  /** Due words the session could review (B). */
  dueAvailable: number;
  /** Words due within `POLICY.pace.upcomingDays` after now. */
  upcomingDue: number;
  /** New words scope and own words still hold (R + C). */
  newWordsAvailable: number;
  /** Expansions: the learner's toggle, at most `max`, and `available` when the caller knows it. */
  expansions: { enabled: boolean; max: number; available?: number };
  speaking: boolean;
  /** The learner's reviewsPerSession: an upper bound in auto mode. */
  reviewCap: number | null;
  pace: PaceProfile;
}

export interface SessionBudget extends SessionContent { estimatedSeconds: number; verdict: PaceVerdict }

function fitReviews(pace: PaceProfile, seconds: number, limit: number, speaking: boolean) {
  let count = 0;
  while (count < limit && reviewSeconds(pace, count + 1, speaking) <= seconds) count += 1;
  return count;
}

/**
 * Splits a session length by the learner's pace (docs/adaptive-pacing.md §3): reviews first, within `reviewShareMax`
 * while new learning remains; new items up to the sustainable count and the time left, at least `minNewItems`.
 * Time the pace holds back from new items is not given to reviews; once new learning runs out, it is.
 */
export function sessionBudget(input: SessionBudgetInput): SessionBudget {
  const { speaking, pace } = input;
  const total = input.minutes * 60 * pace.loadFactor;
  const item = newItemSeconds(pace, speaking);
  const cap = input.reviewCap ?? POLICY.session.reviewsPerSession.max;
  const reviewLimit = Math.max(0, Math.min(input.dueAvailable, cap));
  const newLimit = Math.max(0, Math.min(input.newWordsAvailable, maxNewWordsAuto));
  const expansionLimit = input.expansions.enabled ? Math.max(0, Math.min(input.expansions.max, input.expansions.available ?? Infinity)) : 0;
  const learning = newLimit + expansionLimit > 0;
  const floor = learning ? minNewItems : 0;

  const reviewShare = learning ? Math.min(total * reviewShareMax, total - floor * item) : total;
  const capacity = fitReviews(pace, reviewShare, cap, speaking);
  let reviews = Math.min(reviewLimit, capacity);
  const verdict = sustainableNewItems(pace, { capacity, backlog: input.dueAvailable, upcoming: input.upcomingDue });
  const byTime = Math.floor((total - reviewSeconds(pace, reviews, speaking)) / item);
  const allowed = learning ? Math.max(floor, Math.min(verdict.newItems, byTime)) : 0;

  const guaranteed = Math.min(newLimit, floor);
  const expansions = Math.min(expansionLimit, allowed - guaranteed);
  const newWords = guaranteed + Math.max(0, Math.min(newLimit - guaranteed, allowed - guaranteed - expansions));
  if (newWords === newLimit && expansions === expansionLimit) {
    reviews = Math.max(reviews, fitReviews(pace, total - (newWords + expansions) * item, reviewLimit, speaking));
  }
  const content = { reviews, newWords, expansions };
  return { ...content, estimatedSeconds: estimateSeconds(pace, content, speaking), verdict };
}

export interface SizingSettings {
  dailyNewWordGoal: number | null;
  sessionMinutes: number | null;
  reviewsPerSession: number | null;
  dailySpeaking: boolean;
  expandKnownWords: boolean;
  weeklySessionGoal: number;
}

export interface DailyCounts { backlog: number; upcoming: number; remaining: number; pendingCustom: number }

export const sizeMode = (settings: Pick<SizingSettings, 'sessionMinutes'>): SessionSizeMode =>
  (settings.sessionMinutes === null ? SESSION_SIZE_MODE.FIXED : SESSION_SIZE_MODE.AUTO);

/** Auto mode: the budget, plus the goal and review cap the fixed-mode code paths read. */
export function autoSizing(settings: SizingSettings & { sessionMinutes: number }, counts: DailyCounts, speaking: boolean, pace: PaceProfile) {
  const budget = sessionBudget({
    minutes: settings.sessionMinutes,
    dueAvailable: counts.backlog,
    upcomingDue: counts.upcoming,
    newWordsAvailable: counts.remaining + counts.pendingCustom,
    expansions: { enabled: settings.expandKnownWords, max: POLICY.wordProgress.maxExpansionsPerSession },
    speaking,
    reviewCap: settings.reviewsPerSession,
    pace,
  });
  // An exhausted scope still asks for new words, so the plan reports scope_exhausted instead of "all issued".
  return { budget, goal: budget.newWords || minNewItems, reviewsPerSession: budget.reviews };
}

/** Fixed mode: what the learner's own review cap could sustain; used by auto-balance and shown as a suggestion. */
export function fixedVerdict(settings: SizingSettings & { dailyNewWordGoal: number }, counts: DailyCounts, pace: PaceProfile) {
  const capacity = reviewsPerSession(settings.reviewsPerSession, settings.dailyNewWordGoal);
  return sustainableNewItems(pace, { capacity, backlog: counts.backlog, upcoming: counts.upcoming });
}

/** What both hooks attach: the learner's pace and, with Daily counts, what it allows. */
export interface PaceView { profile: PaceProfile; verdict: PaceVerdict | null }

export type Sized<S> = Omit<S, 'dailyNewWordGoal'> & { dailyNewWordGoal: number; sessionBudget: SessionBudget | null; pace: PaceView };

type LearnerLike = {
  settings: SizingSettings & { autoBalanceNewWords: boolean; override: unknown };
  budget: DailyCounts | null;
  pace: PaceInputs;
};

/** Planner hook: auto mode reads the budget as Daily's goal and review cap; override and auto-balance are fixed-mode only. */
export function withSessionBudget<L extends LearnerLike>(learner: L, microphone: boolean) {
  type Result = Omit<L, 'settings'> & { settings: Sized<L['settings']> };
  const { settings } = learner;
  const profile = paceProfile(learner.pace);
  if (settings.sessionMinutes === null) {
    const verdict = learner.budget && fixedVerdict({ ...settings, dailyNewWordGoal: settings.dailyNewWordGoal! }, learner.budget, profile);
    return { ...learner, settings: { ...settings, sessionBudget: null, pace: { profile, verdict } } } as Result;
  }
  // Outside Daily nothing reads the goal.
  if (!learner.budget) return { ...learner, settings: { ...settings, dailyNewWordGoal: 0, sessionBudget: null, pace: { profile, verdict: null } } } as Result;
  const sized = autoSizing({ ...settings, sessionMinutes: settings.sessionMinutes }, learner.budget, settings.dailySpeaking && microphone, profile);
  return {
    ...learner,
    settings: {
      ...settings, dailyNewWordGoal: sized.goal, reviewsPerSession: sized.reviewsPerSession,
      autoBalanceNewWords: false, override: null, sessionBudget: sized.budget, pace: { profile, verdict: sized.budget.verdict },
    },
  } as Result;
}

type LearnHomeLike = SizingSettings & {
  dueCount: number; upcomingDue: number; remainingNewWords: number; pendingCustomWords: number;
  autoBalanceNewWords: boolean; overrideValue: number | null; overrideMode: unknown; overrideUntil: unknown;
  pace: PaceInputs;
};

/** Learn-home hook, same rule as the planner; speaking follows the setting since the device is unknown. */
export function withSessionBudgetRow<R extends LearnHomeLike>(row: R): Sized<Omit<R, 'pace'>> {
  type Result = Sized<Omit<R, 'pace'>>;
  const profile = paceProfile(row.pace);
  // Words, as the planner counts them.
  const counts = { backlog: row.dueCount, upcoming: row.upcomingDue, remaining: row.remainingNewWords, pendingCustom: row.pendingCustomWords };
  if (row.sessionMinutes === null) {
    const verdict = fixedVerdict({ ...row, dailyNewWordGoal: row.dailyNewWordGoal! }, counts, profile);
    return { ...row, sessionBudget: null, pace: { profile, verdict } } as Result;
  }
  const sized = autoSizing({ ...row, sessionMinutes: row.sessionMinutes }, counts, row.dailySpeaking, profile);
  return {
    ...row, dailyNewWordGoal: sized.goal, reviewsPerSession: sized.reviewsPerSession,
    autoBalanceNewWords: false, overrideValue: null, overrideMode: null, overrideUntil: null, sessionBudget: sized.budget,
    pace: { profile, verdict: sized.budget.verdict },
  } as Result;
}
