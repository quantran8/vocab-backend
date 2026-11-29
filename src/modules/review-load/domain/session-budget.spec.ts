import { SESSION_SIZE_MODE, TEMPLATE } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import {
  autoSizing, estimateMinutes, estimateSeconds, newItemSeconds, REVIEW_TASK_SECONDS, reviewSeconds, sessionBudget, sizeMode,
  withSessionBudget, withSessionBudgetRow, type SessionBudgetInput,
} from './session-budget';

const { reviewShareMax, minNewWordsAuto, maxNewWordsAuto, secondsPerStep } = POLICY.sessionBudget;
const { maxExpansionsPerSession } = POLICY.wordProgress;
const { dailySpeakingCap } = POLICY.review;

const base: SessionBudgetInput = {
  minutes: 10, dueAvailable: 0, newWordsAvailable: 100,
  expansions: { enabled: true, max: maxExpansionsPerSession }, speaking: false, reviewCap: null,
};
const budget = (patch: Partial<SessionBudgetInput>) => sessionBudget({ ...base, ...patch });

describe('per-item estimates', () => {
  it('a review costs one Daily task, between a select and a typing', () => {
    expect(REVIEW_TASK_SECONDS).toBeGreaterThan(secondsPerStep[TEMPLATE.SELECT]);
    expect(REVIEW_TASK_SECONDS).toBeLessThan(secondsPerStep[TEMPLATE.TYPING]);
  });
  it('a new item is its whole learn cycle, plus a recording with speaking on', () => {
    expect(newItemSeconds(false)).toBeGreaterThan(secondsPerStep.learnCard + 4 * secondsPerStep[TEMPLATE.SELECT]);
    expect(newItemSeconds(true) - newItemSeconds(false)).toBe(secondsPerStep[TEMPLATE.RECORDING]);
  });
  it('speaking records only the first dailySpeakingCap reviews', () => {
    const extra = (n: number) => reviewSeconds(n, true) - reviewSeconds(n, false);
    expect(extra(2)).toBeCloseTo(2 * secondsPerStep[TEMPLATE.RECORDING]);
    expect(extra(40)).toBeCloseTo(dailySpeakingCap * secondsPerStep[TEMPLATE.RECORDING]);
  });
  it('estimateMinutes rounds and is 0 only when empty', () => {
    expect(estimateMinutes({ reviews: 0, newWords: 0, expansions: 0 }, false)).toBe(0);
    expect(estimateMinutes({ reviews: 1, newWords: 0, expansions: 0 }, false)).toBe(1);
    const content = { reviews: 20, newWords: 5, expansions: 1 };
    expect(estimateMinutes(content, false)).toBe(Math.round(estimateSeconds(content, false) / 60));
  });
});

describe('sessionBudget', () => {
  it.each([5, 10, 15])('%i minutes with nothing due fills the time with new learning', (minutes) => {
    const result = budget({ minutes });
    expect(result.reviews).toBe(0);
    expect(result.expansions).toBe(maxExpansionsPerSession);
    expect(result.newWords).toBeGreaterThanOrEqual(minNewWordsAuto);
    expect(result.estimatedSeconds).toBeLessThanOrEqual(minutes * 60);
    expect(minutes * 60 - result.estimatedSeconds).toBeLessThan(newItemSeconds(false));
  });

  it('a large backlog takes at most reviewShareMax of the time while new words remain', () => {
    const result = budget({ dueAvailable: 500 });
    expect(reviewSeconds(result.reviews, false)).toBeLessThanOrEqual(600 * reviewShareMax);
    expect(reviewSeconds(result.reviews + 1, false)).toBeGreaterThan(600 * reviewShareMax);
    expect(result.newWords).toBeGreaterThanOrEqual(minNewWordsAuto);
  });

  it('a large backlog gets the whole session once nothing new remains', () => {
    const result = budget({ minutes: 5, dueAvailable: 500, newWordsAvailable: 0, expansions: { enabled: false, max: 3 } });
    expect(result).toMatchObject({ newWords: 0, expansions: 0 });
    expect(result.reviews).toBe(Math.floor(300 / REVIEW_TASK_SECONDS));
  });

  it('a small backlog is reviewed whole and the rest goes to new learning', () => {
    const result = budget({ dueAvailable: 4 });
    expect(result.reviews).toBe(4);
    expect(result.newWords + result.expansions).toBe(Math.floor((600 - reviewSeconds(4, false)) / newItemSeconds(false)));
  });

  it('guarantees minNewWordsAuto even when the reviews would not leave room', () => {
    const result = budget({ minutes: 5, dueAvailable: 500, speaking: true });
    expect(result.newWords).toBe(minNewWordsAuto);
    expect(result.estimatedSeconds).toBeLessThanOrEqual(300 + newItemSeconds(true));
  });

  it('never asks for more new words than scope holds, and gives the rest back to reviews', () => {
    const result = budget({ minutes: 5, dueAvailable: 500, newWordsAvailable: 1, expansions: { enabled: false, max: 3 } });
    expect(result.newWords).toBe(1);
    expect(result.reviews).toBe(Math.floor((300 - newItemSeconds(false)) / REVIEW_TASK_SECONDS));
  });

  it('expansions come after the guaranteed new words, at most the max, and only with the toggle on', () => {
    expect(budget({}).expansions).toBe(maxExpansionsPerSession);
    expect(budget({ expansions: { enabled: false, max: 3 } }).expansions).toBe(0);
    expect(budget({ expansions: { enabled: true, max: 3, available: 1 } }).expansions).toBe(1);
    // 5 minutes and a full backlog leave room for the guaranteed new words only.
    expect(budget({ minutes: 5, dueAvailable: 500 })).toMatchObject({ newWords: minNewWordsAuto, expansions: 0 });
  });

  it('expansions fill the new-learning time when scope has no new words', () => {
    const result = budget({ newWordsAvailable: 0 });
    expect(result).toMatchObject({ newWords: 0, expansions: maxExpansionsPerSession });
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
    const off = budget({ dueAvailable: 500 });
    const on = budget({ dueAvailable: 500, speaking: true });
    expect(on.reviews).toBeLessThan(off.reviews);
  });

  it('an empty session is empty', () => {
    expect(budget({ newWordsAvailable: 0, expansions: { enabled: false, max: 3 } }))
      .toEqual({ reviews: 0, newWords: 0, expansions: 0, estimatedSeconds: 0 });
  });

  it('more minutes never give fewer items', () => {
    for (const due of [0, 5, 30, 500]) {
      const sizes = [5, 10, 15].map((minutes) => budget({ minutes, dueAvailable: due }));
      for (let i = 1; i < sizes.length; i += 1) {
        expect(sizes[i].reviews).toBeGreaterThanOrEqual(sizes[i - 1].reviews);
        expect(sizes[i].newWords + sizes[i].expansions).toBeGreaterThanOrEqual(sizes[i - 1].newWords + sizes[i - 1].expansions);
      }
    }
  });
});

const settings = { dailyNewWordGoal: null, sessionMinutes: 10, reviewsPerSession: null, dailySpeaking: false, expandKnownWords: true };
const counts = { backlog: 500, remaining: 100, pendingCustom: 0 };

describe('autoSizing', () => {
  it('feeds the budget as goal and review cap', () => {
    const sized = autoSizing(settings, counts, false);
    expect(sized.goal).toBe(sized.budget.newWords);
    expect(sized.reviewsPerSession).toBe(sized.budget.reviews);
  });
  it('still asks for new words when scope is exhausted', () => {
    expect(autoSizing(settings, { ...counts, remaining: 0 }, false).goal).toBe(minNewWordsAuto);
  });
  it('counts own words as new words', () => {
    expect(autoSizing(settings, { backlog: 0, remaining: 0, pendingCustom: 1 }, false).budget.newWords).toBe(1);
  });
});

describe('hooks', () => {
  const override = { value: 2, mode: 'until_backlog_clear', until: null };
  const learner = { settings: { ...settings, autoBalanceNewWords: true, override }, budget: counts, activeTopics: [] };

  it('sizeMode follows sessionMinutes', () => {
    expect(sizeMode({ sessionMinutes: 5 })).toBe(SESSION_SIZE_MODE.AUTO);
    expect(sizeMode({ sessionMinutes: null })).toBe(SESSION_SIZE_MODE.FIXED);
  });

  it('fixed mode passes the settings through', () => {
    const fixed = { ...learner, settings: { ...learner.settings, dailyNewWordGoal: 5, sessionMinutes: null } };
    expect(withSessionBudget(fixed, true).settings).toEqual({ ...fixed.settings, sessionBudget: null });
  });

  it('auto mode replaces goal and review cap and drops override and auto-balance', () => {
    const { settings: sized } = withSessionBudget(learner, true);
    expect(sized).toMatchObject({ autoBalanceNewWords: false, override: null });
    expect(sized.dailyNewWordGoal).toBe(sized.sessionBudget!.newWords);
    expect(sized.reviewsPerSession).toBe(sized.sessionBudget!.reviews);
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
      ...settings, dueCount: counts.backlog, remainingNewWords: counts.remaining, pendingCustomWords: 0,
      autoBalanceNewWords: true, overrideValue: 2, overrideMode: 'until_backlog_clear', overrideUntil: null,
    };
    const sized = withSessionBudgetRow(row);
    expect(sized.sessionBudget).toEqual(withSessionBudget(learner, true).settings.sessionBudget);
    expect(sized).toMatchObject({ overrideValue: null, overrideMode: null, autoBalanceNewWords: false });
    expect(withSessionBudgetRow({ ...row, sessionMinutes: null, dailyNewWordGoal: 5 })).toMatchObject({ dailyNewWordGoal: 5, overrideValue: 2, sessionBudget: null });
  });
});
