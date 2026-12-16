import { PACE_REASON, SESSION_SIZE_MODE, TEMPLATE } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { paceProfile, PRIOR_NEW_ITEM_SECONDS, PRIOR_REVIEW_SECONDS, type PaceInputs, type PaceProfile } from './pace';
import {
  autoSizing, estimateMinutes, estimateSeconds, newItemSeconds, reviewSeconds, sessionBudget, sizeMode,
  withSessionBudget, withSessionBudgetRow, type SessionBudgetInput,
} from './session-budget';

const { reviewShareMax, minNewItems, maxNewWordsAuto, secondsPerStep } = POLICY.sessionBudget;
const { maxExpansionsPerSession } = POLICY.wordProgress;
const { dailySpeakingCap } = POLICY.review;

const starting = paceProfile({ stored: null, attendance: { sessions: 0, historyDays: 0 }, weeklySessionGoal: 5 });
// A learner whose pace allows plenty of new words, so time is the only limit.
const roomy: PaceProfile = { ...starting, reviewsPerNewWord: 0.01 };

const base: SessionBudgetInput = {
  minutes: 10, dueAvailable: 0, upcomingDue: 0, newWordsAvailable: 100,
  expansions: { enabled: true, max: maxExpansionsPerSession }, speaking: false, reviewCap: null, pace: roomy,
};
const budget = (patch: Partial<SessionBudgetInput>) => sessionBudget({ ...base, ...patch });

describe('per-item estimates', () => {
  it('the starting review is one Daily task, between a select and a typing', () => {
    expect(PRIOR_REVIEW_SECONDS).toBeGreaterThan(secondsPerStep[TEMPLATE.SELECT]);
    expect(PRIOR_REVIEW_SECONDS).toBeLessThan(secondsPerStep[TEMPLATE.TYPING]);
  });
  it('the starting new item is its whole learn cycle, plus a recording with speaking on', () => {
    expect(PRIOR_NEW_ITEM_SECONDS).toBeGreaterThan(secondsPerStep.learnCard + 4 * secondsPerStep[TEMPLATE.SELECT]);
    expect(newItemSeconds(starting, true) - newItemSeconds(starting, false)).toBe(secondsPerStep[TEMPLATE.RECORDING]);
  });
  it('speaking records only the first dailySpeakingCap reviews', () => {
    const extra = (n: number) => reviewSeconds(starting, n, true) - reviewSeconds(starting, n, false);
    expect(extra(2)).toBeCloseTo(2 * secondsPerStep[TEMPLATE.RECORDING]);
    expect(extra(40)).toBeCloseTo(dailySpeakingCap * secondsPerStep[TEMPLATE.RECORDING]);
  });
  it('estimates use the learner\'s own pace', () => {
    const fast = { ...starting, reviewSeconds: 5, newItemSeconds: 20 };
    expect(estimateSeconds(fast, { reviews: 4, newWords: 2, expansions: 1 }, false)).toBe(4 * 5 + 3 * 20);
  });
  it('estimateMinutes rounds and is 0 only when empty', () => {
    expect(estimateMinutes(starting, { reviews: 0, newWords: 0, expansions: 0 }, false)).toBe(0);
    expect(estimateMinutes(starting, { reviews: 1, newWords: 0, expansions: 0 }, false)).toBe(1);
    const content = { reviews: 20, newWords: 5, expansions: 1 };
    expect(estimateMinutes(starting, content, false)).toBe(Math.round(estimateSeconds(starting, content, false) / 60));
  });
});

describe('sessionBudget', () => {
  it.each([5, 10, 15])('%i minutes with nothing due and a roomy pace fills the time with new learning', (minutes) => {
    const result = budget({ minutes });
    expect(result.reviews).toBe(0);
    expect(result.expansions).toBe(maxExpansionsPerSession);
    expect(result.newWords).toBeGreaterThanOrEqual(minNewItems);
    expect(result.estimatedSeconds).toBeLessThanOrEqual(minutes * 60);
    expect(minutes * 60 - result.estimatedSeconds).toBeLessThan(newItemSeconds(roomy, false));
  });

  it('a backlog larger than one session: reviews fill reviewShareMax, one new item, reason catching_up', () => {
    const result = budget({ dueAvailable: 500 });
    expect(reviewSeconds(roomy, result.reviews, false)).toBeLessThanOrEqual(600 * reviewShareMax);
    expect(reviewSeconds(roomy, result.reviews + 1, false)).toBeGreaterThan(600 * reviewShareMax);
    expect(result.newWords + result.expansions).toBe(minNewItems);
    expect(result.verdict.reason).toBe(PACE_REASON.CATCHING_UP);
  });

  it('the pace, not the clock, limits new items; the time it holds back is not given to reviews', () => {
    const slow = { ...starting, reviewsPerNewWord: 6 };
    const result = budget({ minutes: 15, dueAvailable: 4, upcomingDue: 70, pace: slow });
    expect(result.reviews).toBe(4);
    expect(result.newWords + result.expansions).toBe(result.verdict.newItems);
    expect(result.estimatedSeconds).toBeLessThan(15 * 60 - newItemSeconds(slow, false));
  });

  it('recall below target slows new learning', () => {
    const good = budget({ minutes: 15, pace: { ...starting, reviewsPerNewWord: 2 } });
    const weak = budget({ minutes: 15, pace: { ...starting, reviewsPerNewWord: 2, recallRate: POLICY.pace.recallTarget - 0.1 } });
    expect(weak.newWords + weak.expansions).toBeLessThan(good.newWords + good.expansions);
    expect(weak.verdict.reason).toBe(PACE_REASON.RECALL_BELOW_TARGET);
  });

  it('feeling heavy shrinks the whole session', () => {
    const normal = budget({ minutes: 5, dueAvailable: 500 });
    const heavy = budget({ minutes: 5, dueAvailable: 500, pace: { ...roomy, loadFactor: 0.7 } });
    expect(heavy.reviews).toBeLessThan(normal.reviews);
    expect(heavy.estimatedSeconds).toBeLessThanOrEqual(5 * 60 * 0.7 + newItemSeconds(roomy, false));
  });

  it('a faster learner gets more in the same minutes', () => {
    const fast = { ...roomy, reviewSeconds: 6 };
    expect(budget({ dueAvailable: 500, pace: fast }).reviews).toBeGreaterThan(budget({ dueAvailable: 500 }).reviews);
  });

  it('a large backlog gets the whole session once nothing new remains', () => {
    const result = budget({ minutes: 5, dueAvailable: 500, newWordsAvailable: 0, expansions: { enabled: false, max: 3 } });
    expect(result).toMatchObject({ newWords: 0, expansions: 0 });
    expect(result.reviews).toBe(Math.floor(300 / roomy.reviewSeconds));
  });

  it('a small backlog is reviewed whole and the rest goes to new learning', () => {
    const result = budget({ dueAvailable: 4 });
    expect(result.reviews).toBe(4);
    expect(result.newWords + result.expansions).toBe(Math.floor((600 - reviewSeconds(roomy, 4, false)) / newItemSeconds(roomy, false)));
  });

  it('guarantees minNewItems even when the reviews would not leave room', () => {
    const result = budget({ minutes: 5, dueAvailable: 500, speaking: true });
    expect(result.newWords).toBe(minNewItems);
    expect(result.estimatedSeconds).toBeLessThanOrEqual(300 + newItemSeconds(roomy, true));
  });

  it('never asks for more new words than scope holds, and gives the rest back to reviews', () => {
    const result = budget({ minutes: 5, dueAvailable: 500, newWordsAvailable: 1, expansions: { enabled: false, max: 3 } });
    expect(result.newWords).toBe(1);
    expect(result.reviews).toBe(Math.floor((300 - newItemSeconds(roomy, false)) / roomy.reviewSeconds));
  });

  it('expansions come after the guaranteed new word, at most the max, and only with the toggle on', () => {
    expect(budget({}).expansions).toBe(maxExpansionsPerSession);
    expect(budget({ expansions: { enabled: false, max: 3 } }).expansions).toBe(0);
    expect(budget({ expansions: { enabled: true, max: 3, available: 1 } }).expansions).toBe(1);
    expect(budget({ minutes: 5, dueAvailable: 500 })).toMatchObject({ newWords: minNewItems, expansions: 0 });
  });

  it('expansions fill the new-learning time when scope has no new words', () => {
    expect(budget({ newWordsAvailable: 0 })).toMatchObject({ newWords: 0, expansions: maxExpansionsPerSession });
  });

  it('reviewsPerSession stays an upper bound', () => {
    expect(budget({ dueAvailable: 500, reviewCap: 7 }).reviews).toBe(7);
    expect(budget({ minutes: 15, dueAvailable: 500, newWordsAvailable: 0, expansions: { enabled: false, max: 3 } }).reviews)
      .toBe(POLICY.session.reviewsPerSession.max);
  });

  it('caps new words at maxNewWordsAuto', () => {
    expect(budget({ minutes: 60 }).newWords).toBe(maxNewWordsAuto);
  });

  it('speaking on means fewer items in the same time', () => {
    expect(budget({ dueAvailable: 500, speaking: true }).reviews).toBeLessThan(budget({ dueAvailable: 500 }).reviews);
  });

  it('an empty session is empty', () => {
    expect(budget({ newWordsAvailable: 0, expansions: { enabled: false, max: 3 } }))
      .toMatchObject({ reviews: 0, newWords: 0, expansions: 0, estimatedSeconds: 0 });
  });

  it('more minutes never give fewer items', () => {
    for (const due of [0, 5, 30, 500]) {
      for (const pace of [starting, roomy]) {
        const sizes = [5, 10, 15].map((minutes) => budget({ minutes, dueAvailable: due, upcomingDue: 20, pace }));
        for (let i = 1; i < sizes.length; i += 1) {
          expect(sizes[i].reviews).toBeGreaterThanOrEqual(sizes[i - 1].reviews);
          expect(sizes[i].newWords + sizes[i].expansions).toBeGreaterThanOrEqual(sizes[i - 1].newWords + sizes[i - 1].expansions);
        }
      }
    }
  });
});

const paceInputs: PaceInputs = { stored: null, attendance: { sessions: 0, historyDays: 0 }, weeklySessionGoal: 5 };
const settings = { dailyNewWordGoal: null, sessionMinutes: 10, reviewsPerSession: null, dailySpeaking: false, expandKnownWords: true, weeklySessionGoal: 5 };
const counts = { backlog: 500, upcoming: 0, remaining: 100, pendingCustom: 0 };

describe('autoSizing', () => {
  it('feeds the budget as goal and review cap', () => {
    const sized = autoSizing(settings, counts, false, starting);
    expect(sized.goal).toBe(sized.budget.newWords);
    expect(sized.reviewsPerSession).toBe(sized.budget.reviews);
  });
  it('still asks for new words when scope is exhausted', () => {
    expect(autoSizing(settings, { ...counts, remaining: 0 }, false, starting).goal).toBe(minNewItems);
  });
  it('counts own words as new words', () => {
    expect(autoSizing(settings, { backlog: 0, upcoming: 0, remaining: 0, pendingCustom: 1 }, false, starting).budget.newWords).toBe(1);
  });
});

describe('hooks', () => {
  const override = { value: 2, mode: 'until_backlog_clear', until: null };
  const learner = { settings: { ...settings, autoBalanceNewWords: true, override }, budget: counts, activeTopics: [], pace: paceInputs };

  it('sizeMode follows sessionMinutes', () => {
    expect(sizeMode({ sessionMinutes: 5 })).toBe(SESSION_SIZE_MODE.AUTO);
    expect(sizeMode({ sessionMinutes: null })).toBe(SESSION_SIZE_MODE.FIXED);
  });

  it('fixed mode keeps the settings and adds what the pace sustains', () => {
    const fixed = { ...learner, settings: { ...learner.settings, dailyNewWordGoal: 5, sessionMinutes: null } };
    const { settings: sized } = withSessionBudget(fixed, true);
    expect(sized).toMatchObject({ ...fixed.settings, sessionBudget: null });
    expect(sized.pace.verdict).toEqual({ newItems: minNewItems, reason: PACE_REASON.CATCHING_UP });
  });

  it('auto mode replaces goal and review cap and drops override and auto-balance', () => {
    const { settings: sized } = withSessionBudget(learner, true);
    expect(sized).toMatchObject({ autoBalanceNewWords: false, override: null });
    expect(sized.dailyNewWordGoal).toBe(sized.sessionBudget!.newWords);
    expect(sized.reviewsPerSession).toBe(sized.sessionBudget!.reviews);
    expect(sized.pace.verdict).toBe(sized.sessionBudget!.verdict);
  });

  it('speaking needs both the setting and a microphone', () => {
    const speaking = { ...learner, settings: { ...learner.settings, dailySpeaking: true } };
    expect(withSessionBudget(speaking, false).settings.sessionBudget).toEqual(withSessionBudget(learner, true).settings.sessionBudget);
    expect(withSessionBudget(speaking, true).settings.sessionBudget!.reviews).toBeLessThan(withSessionBudget(learner, true).settings.sessionBudget!.reviews);
  });

  it('outside Daily auto mode has no budget', () => {
    expect(withSessionBudget({ ...learner, budget: null }, true).settings.sessionBudget).toBeNull();
  });

  it('the learn-home row gets the same budget', () => {
    const row = {
      ...settings, dueCount: counts.backlog, upcomingDue: 0, remainingNewWords: counts.remaining, pendingCustomWords: 0,
      autoBalanceNewWords: true, overrideValue: 2, overrideMode: 'until_backlog_clear', overrideUntil: null, pace: paceInputs,
    };
    const sized = withSessionBudgetRow(row);
    expect(sized.sessionBudget).toEqual(withSessionBudget(learner, true).settings.sessionBudget);
    expect(sized).toMatchObject({ overrideValue: null, overrideMode: null, autoBalanceNewWords: false });
    expect(withSessionBudgetRow({ ...row, sessionMinutes: null, dailyNewWordGoal: 5 })).toMatchObject({ dailyNewWordGoal: 5, overrideValue: 2, sessionBudget: null });
  });
});
