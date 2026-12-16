import { MEMORY_SIGNAL, PACE_REASON, TASK_PHASE, TEMPLATE } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import {
  addSample, EMPTY_PACE, paceProfile, paceSample, PRIOR_NEW_ITEM_SECONDS, PRIOR_REVIEW_SECONDS, sustainableNewItems,
  type PaceProfile, type PaceSampleInput, type StoredPace,
} from './pace';

const P = POLICY.pace;
const issuedAt = new Date('2026-12-15T04:00:00Z');
const at = (seconds: number) => new Date(issuedAt.getTime() + seconds * 1000);
const task = (phase: string, ms: number, template: string = TEMPLATE.SELECT) => ({ phase, template, elapsedMs: [ms / 2, ms] });
const sample = (patch: Partial<PaceSampleInput>) => paceSample({ tasks: [], learnSteps: 0, issuedAt, committedAt: at(60), reviewed: [], ...patch });

describe('paceSample', () => {
  it('splits measured wall time into reviews and new items, cards counting as transitions', () => {
    // 2 reviews (4 s + 6 s), 1 new item with 2 tasks (3 s + 3 s): 16 s of tasks; 4 task units + 1 card × 2 units = 6 units.
    const tasks = [task(TASK_PHASE.DUE_REVIEW, 4000), task(TASK_PHASE.DUE_REVIEW, 6000), task(TASK_PHASE.NEW_PRACTICE, 3000), task(TASK_PHASE.NEW_PRACTICE, 3000)];
    const result = sample({ tasks, learnSteps: 1, committedAt: at(28) });
    const gap = (28_000 - 16_000) / 6;
    expect(result).toMatchObject({ reviewCount: 2, newCount: 1 });
    expect(result.reviewMs).toBeCloseTo(10_000 + 2 * gap);
    expect(result.newMs).toBeCloseTo(6_000 + (2 + P.cardTransitionUnits) * gap);
  });

  it('uses the starting transition when the plan was fetched long before the session', () => {
    const result = sample({ tasks: [task(TASK_PHASE.DUE_REVIEW, 5000)], committedAt: at(3600) });
    expect(result.reviewMs).toBe(5000 + P.transitionSecondsPrior * 1000);
  });

  it('leaves recordings out of task time and of wall time', () => {
    const tasks = [task(TASK_PHASE.DUE_REVIEW, 4000), task(TASK_PHASE.DUE_REVIEW, 20_000, TEMPLATE.RECORDING)];
    const result = sample({ tasks, committedAt: at(26) });
    expect(result).toMatchObject({ reviewCount: 1, reviewMs: 6000 });
  });

  it('drops times, not recall, when a task has no elapsedMs', () => {
    const tasks = [task(TASK_PHASE.DUE_REVIEW, 4000), { phase: TASK_PHASE.DUE_REVIEW, template: TEMPLATE.SELECT, elapsedMs: [undefined] }];
    const reviewed = [MEMORY_SIGNAL.UNAIDED_RECALL, MEMORY_SIGNAL.RECOGNITION_SUCCESS, MEMORY_SIGNAL.FAILED_RECALL, MEMORY_SIGNAL.ASSISTED_RECALL];
    expect(sample({ tasks, reviewed })).toEqual({ ...EMPTY_PACE, recallHits: 2, recallAttempts: 4 });
  });

  it('counts known checks as part of the new item', () => {
    const tasks = [task(TASK_PHASE.KNOWN_CHECK, 5000, TEMPLATE.TYPING)];
    expect(sample({ tasks, learnSteps: 1, committedAt: at(3600) }).newMs).toBe(5000 + (1 + P.cardTransitionUnits) * P.transitionSecondsPrior * 1000);
  });
});

describe('addSample', () => {
  it('decays the old sums before adding, and keeps a pair the sample did not measure', () => {
    const stored = { ...EMPTY_PACE, reviewMs: 10_000, reviewCount: 2, newMs: 30_000, newCount: 1 };
    const next = addSample(stored, { ...EMPTY_PACE, reviewMs: 5000, reviewCount: 1 });
    expect(next.reviewMs).toBeCloseTo(10_000 * P.decay + 5000);
    expect(next.reviewCount).toBeCloseTo(2 * P.decay + 1);
    expect(next).toMatchObject({ newMs: 30_000, newCount: 1 });
  });
});

const stored = (patch: Partial<StoredPace>): StoredPace => ({ ...EMPTY_PACE, loadFactor: 1, reviewsPerNewWord: null, newWordsMeasured: 0, ...patch });
const noAttendance = { sessions: 0, historyDays: 0 };

describe('paceProfile', () => {
  it('a new learner gets the starting pace', () => {
    const profile = paceProfile({ stored: null, attendance: noAttendance, weeklySessionGoal: 5 });
    expect(profile.reviewSeconds).toBeCloseTo(PRIOR_REVIEW_SECONDS);
    expect(profile.newItemSeconds).toBeCloseTo(PRIOR_NEW_ITEM_SECONDS);
    expect(profile).toMatchObject({ recallRate: POLICY.fsrs.desiredRetention, reviewsPerNewWord: P.prior.reviewsPerNewWord, sessionsPerWeek: 5, loadFactor: 1 });
  });

  it('moves toward the learner\'s own measures as samples grow', () => {
    const few = paceProfile({ stored: stored({ newMs: 20_000, newCount: 1 }), attendance: noAttendance, weeklySessionGoal: 5 });
    const many = paceProfile({ stored: stored({ newMs: 20_000 * 50, newCount: 50 }), attendance: noAttendance, weeklySessionGoal: 5 });
    expect(few.newItemSeconds).toBeLessThan(PRIOR_NEW_ITEM_SECONDS);
    expect(many.newItemSeconds).toBeLessThan(few.newItemSeconds);
    expect(many.newItemSeconds - 20).toBeLessThan(2);
  });

  it('reads recall, cost per new word and attendance', () => {
    const profile = paceProfile({
      stored: stored({ recallHits: 160, recallAttempts: 200, reviewsPerNewWord: 6, newWordsMeasured: 200, loadFactor: 0.85 }),
      attendance: { sessions: 8, historyDays: 28 },
      weeklySessionGoal: 5,
    });
    expect(profile.recallRate).toBeCloseTo((0.9 * P.priorWeight.recallAttempts + 160) / (P.priorWeight.recallAttempts + 200));
    expect(profile.reviewsPerNewWord).toBeCloseTo((4 * 20 + 6 * 200) / 220);
    expect(profile.sessionsPerWeek).toBeCloseTo((5 + 2 * 4) / 5);
    expect(profile.loadFactor).toBe(0.85);
  });
});

const pace = (patch: Partial<PaceProfile> = {}): PaceProfile => ({
  reviewSeconds: 9, newItemSeconds: 30, recallRate: 0.9, reviewsPerNewWord: 4, sessionsPerWeek: 7, loadFactor: 1, ...patch,
});

describe('sustainableNewItems', () => {
  it('catching up: one new item while more is due than a session holds', () => {
    expect(sustainableNewItems(pace(), { capacity: 20, backlog: 21, upcoming: 0 })).toEqual({ newItems: 1, reason: PACE_REASON.CATCHING_UP });
  });

  it('spare review room divided by the reviews a new word costs', () => {
    // 14 upcoming over 7 sessions a week: 2 arrive per session; (20 - 2) / 4 = 4.5.
    expect(sustainableNewItems(pace(), { capacity: 20, backlog: 5, upcoming: 14 })).toEqual({ newItems: 4, reason: PACE_REASON.STEADY });
  });

  it('fewer sessions a week means more arrivals per session', () => {
    const daily = sustainableNewItems(pace(), { capacity: 20, backlog: 0, upcoming: 28 }).newItems;
    const twice = sustainableNewItems(pace({ sessionsPerWeek: 2 }), { capacity: 20, backlog: 0, upcoming: 28 }).newItems;
    expect(twice).toBeLessThan(daily);
  });

  it('recall below target slows new words, never below one', () => {
    const verdict = sustainableNewItems(pace({ recallRate: P.recallTarget - 0.1 }), { capacity: 20, backlog: 0, upcoming: 0 });
    expect(verdict).toEqual({ newItems: Math.floor(5 * (1 - 0.1 * P.recallSensitivity)), reason: PACE_REASON.RECALL_BELOW_TARGET });
    expect(sustainableNewItems(pace({ recallRate: P.recallTarget }), { capacity: 20, backlog: 0, upcoming: 0 }).reason).toBe(PACE_REASON.STEADY);
    expect(sustainableNewItems(pace({ recallRate: 0.3 }), { capacity: 2, backlog: 0, upcoming: 0 }).newItems).toBe(1);
  });

  it('a learner who forgets more pays more per new word', () => {
    const load = { capacity: 20, backlog: 0, upcoming: 0 };
    expect(sustainableNewItems(pace({ reviewsPerNewWord: 8 }), load).newItems).toBeLessThan(sustainableNewItems(pace(), load).newItems);
  });
});
