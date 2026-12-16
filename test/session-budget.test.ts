import { eq, sql } from 'drizzle-orm';
import { POLICY } from '../src/config/policy';
import { userLearningPace, userSettings } from '../src/db/schema';
import { paceProfile } from '../src/modules/review-load/domain/pace';
import { estimateMinutes, sessionBudget } from '../src/modules/review-load/domain/session-budget';
import { CAPS, createHarness, Harness, seedWord } from './support/app';
import { answers, learnIds } from './support/driver';

const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => seedWord(i + from));
const expansions = { enabled: true, max: POLICY.wordProgress.maxExpansionsPerSession };

describe('session length (auto mode)', () => {
  let h: Harness;
  let auth: string;

  const api = (method: 'get' | 'post' | 'put' | 'delete', path: string) =>
    h.http()[method](path).set('Authorization', `Bearer ${auth}`);
  const settings = (body: object) => api('put', '/v1/me/settings').send(body);
  const plan = async (extra: object = {}) =>
    (await api('post', '/v1/sessions/plan').send({ mode: 'daily', capabilities: CAPS, ...extra }).expect(200)).body;
  const home = async () => (await api('get', '/v1/me/learn-home').expect(200)).body;
  // Due words the plan tests; with speaking on a word may also get a recording.
  const reviews = (p: { reviewWords: unknown[] }) => p.reviewWords;
  async function onboard(n: number) {
    const seeded = await h.seed('topic-a', words(n));
    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'B1' }).expect(200);
    await api('put', '/v1/me/scope').send({ collectionId: seeded.collectionId, topicIds: [seeded.topicId] }).expect(200);
  }
  // The learner's pace as the server reads it; `attendance` is what the last 28 days hold.
  async function pace(attendance = { sessions: 0, historyDays: 0 }) {
    const [stored] = await h.db.select().from(userLearningPace);
    const { weeklySessionGoal } = await h.first(userSettings);
    return paceProfile({ stored: stored ?? null, attendance, weeklySessionGoal });
  }
  async function learn(n: number) {
    await settings({ dailyNewWordGoal: n }).expect(200);
    const p = await plan();
    await api('post', `/v1/sessions/${p.sessionId}/commit`).send(answers(p)).expect(200);
  }

  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => {
    await h.reset();
    h.planner.setRng(Math.random);
    auth = await h.token('user-1');
  });

  describe('settings', () => {
    it('a new learner starts fixed at 5; sessionMinutes and dailyNewWordGoal switch the mode', async () => {
      const me = async () => (await api('get', '/v1/me').expect(200)).body.settings;
      expect(await me()).toMatchObject({ dailyNewWordGoal: 5, sessionMinutes: null });

      expect((await settings({ sessionMinutes: 10 }).expect(200)).body).toMatchObject({ dailyNewWordGoal: null, sessionMinutes: 10 });
      expect(await me()).toMatchObject({ dailyNewWordGoal: null, sessionMinutes: 10 });
      // Other settings leave the mode alone.
      await settings({ dailySpeaking: true }).expect(200);
      expect(await me()).toMatchObject({ dailyNewWordGoal: null, sessionMinutes: 10 });

      expect((await settings({ dailyNewWordGoal: 7 }).expect(200)).body).toMatchObject({ dailyNewWordGoal: 7, sessionMinutes: null });
      expect(await me()).toMatchObject({ dailyNewWordGoal: 7, sessionMinutes: null });
    });

    it('rejects both at once and lengths outside the options', async () => {
      await settings({ sessionMinutes: 10, dailyNewWordGoal: 5 }).expect(400);
      for (const sessionMinutes of [0, 7, 20, 5.5, null]) await settings({ sessionMinutes }).expect(400);
      expect(await h.first(userSettings)).toMatchObject({ dailyNewWordGoal: 5, sessionMinutes: null });
    });

    it('the database holds exactly one of the two', async () => {
      await api('get', '/v1/me').expect(200);
      const set = (patch: Partial<typeof userSettings.$inferInsert>) => h.db.update(userSettings).set(patch).where(sql`true`);
      await expect(set({ sessionMinutes: 10 })).rejects.toThrow();
      await expect(set({ dailyNewWordGoal: null })).rejects.toThrow();
      await expect(set({ dailyNewWordGoal: null, sessionMinutes: 7 })).rejects.toThrow();
      await set({ dailyNewWordGoal: null, sessionMinutes: 15 });
      expect(await h.first(userSettings)).toMatchObject({ dailyNewWordGoal: null, sessionMinutes: 15 });
    });
  });

  describe('Daily plan', () => {
    it('with nothing due, fills the time with new words', async () => {
      await onboard(40);
      await settings({ sessionMinutes: 10 }).expect(200);
      const starting = await pace();
      const expected = sessionBudget({ minutes: 10, dueAvailable: 0, upcomingDue: 0, newWordsAvailable: 40, expansions, speaking: false, reviewCap: null, pace: starting });
      const p = await plan();
      // No Word is settled yet, so the expansion slots spill to new words.
      const issued = expected.newWords + expected.expansions;
      expect(p.newWords).toEqual({ requested: expected.newWords, issued, expansions: 0, withheldReason: null });
      expect(learnIds(p)).toHaveLength(issued);

      const view = await home();
      expect(view.sessionSize).toMatchObject({
        mode: 'auto', sessionMinutes: 10, estimatedMinutes: estimateMinutes(starting, expected, false),
      });
      expect(view.reviewLoad).toMatchObject({ effectiveNewPerSession: expected.newWords, newWordReason: 'goal', dueCap: 0 });
      // The card shows what the plan issues, spill included.
      expect(view.sessionSize.content).toEqual({ reviews: 0, newWords: issued, expansions: 0 });
    });

    it.each([
      [5, 'a large backlog: reviews stop at their share and one new word while catching up'],
      [15, 'a long session reviews the whole backlog'],
    ])('%i minutes, %s', async (minutes) => {
      await onboard(60);
      await learn(30);
      h.clock.advance(24 * 365);
      await settings({ sessionMinutes: minutes }).expect(200);
      const learner = await pace({ sessions: 0, historyDays: POLICY.pace.attendanceDays });
      const expected = sessionBudget({ minutes, dueAvailable: 30, upcomingDue: 0, newWordsAvailable: 30, expansions, speaking: false, reviewCap: null, pace: learner });
      const p = await plan();
      expect(reviews(p)).toHaveLength(expected.reviews);
      // The seeded Words have one Meaning each, so expansion slots spill to new words.
      expect(p.newWords).toEqual({ requested: expected.newWords, issued: expected.newWords + expected.expansions, expansions: 0, withheldReason: null });
      expect((await home()).reviewLoad).toMatchObject({ backlog: 30, dueCap: expected.reviews, effectiveNewPerSession: expected.newWords });
      if (minutes === 5) {
        expect(expected.reviews).toBeLessThan(30);
        expect(expected.newWords).toBe(POLICY.sessionBudget.minNewItems);
        expect((await home()).pace).toMatchObject({ reason: 'catching_up', suggestedNewPerSession: POLICY.sessionBudget.minNewItems });
      } else {
        expect(expected.reviews).toBe(30);
      }
    });

    it('reviewsPerSession stays an upper bound, and speaking shrinks the budget', async () => {
      await onboard(60);
      await learn(30);
      h.clock.advance(24 * 365);
      await settings({ sessionMinutes: 5, reviewsPerSession: 4 }).expect(200);
      expect(reviews(await plan())).toHaveLength(4);

      await settings({ reviewsPerSession: null, dailySpeaking: true }).expect(200);
      const learner = await pace({ sessions: 0, historyDays: POLICY.pace.attendanceDays });
      const input = { minutes: 5, dueAvailable: 30, upcomingDue: 0, newWordsAvailable: 30, expansions, reviewCap: null, pace: learner };
      const speaking = sessionBudget({ ...input, speaking: true });
      expect(reviews(await plan())).toHaveLength(speaking.reviews);
      // Without a microphone the plan has no recordings, so its budget leaves them out.
      const silent = sessionBudget({ ...input, speaking: false });
      expect(speaking.reviews).toBeLessThan(silent.reviews);
      expect(reviews(await plan({ capabilities: { ...CAPS, microphone: false } }))).toHaveLength(silent.reviews);
    });

    it('reports scope_exhausted when nothing new is left', async () => {
      await onboard(3);
      await learn(3);
      await settings({ sessionMinutes: 5 }).expect(200);
      expect((await plan()).newWords).toEqual({ requested: POLICY.sessionBudget.minNewItems, issued: 0, expansions: 0, withheldReason: 'scope_exhausted' });
    });

    it('fixed mode is unchanged and shows an estimate', async () => {
      await onboard(20);
      await settings({ dailyNewWordGoal: 5 }).expect(200);
      expect((await plan()).newWords).toEqual({ requested: 5, issued: 5, expansions: 0, withheldReason: null });
      expect((await home()).sessionSize).toMatchObject({
        mode: 'fixed', sessionMinutes: null, estimatedMinutes: estimateMinutes(await pace(), { reviews: 0, newWords: 5, expansions: 0 }, false),
      });
    });
  });

  describe('fixed-mode controls', () => {
    it('auto mode rejects a new-word override, and switching to it drops one', async () => {
      await onboard(20);
      await api('put', '/v1/me/new-word-override').send({ value: 2, mode: 'until_backlog_clear' }).expect(200);
      await settings({ autoBalanceNewWords: true, sessionMinutes: 10 }).expect(200);
      expect(await h.first(userSettings)).toMatchObject({ newWordOverride: null, newWordOverrideMode: null, autoBalanceNewWords: true });

      const res = await api('put', '/v1/me/new-word-override').send({ value: 2, mode: 'until_backlog_clear' }).expect(409);
      expect(res.body.code).toBe('NEW_WORD_OVERRIDE_AUTO_MODE');
      // The stored auto-balance choice comes back with fixed mode; auto mode ignores it.
      expect((await home()).reviewLoad).toMatchObject({ override: null, autoBalance: false, promptChoice: false });

      await settings({ dailyNewWordGoal: 5 }).expect(200);
      await api('put', '/v1/me/new-word-override').send({ value: 2, mode: 'until_backlog_clear' }).expect(200);
      expect((await home()).reviewLoad).toMatchObject({ autoBalance: true });
      expect(await h.first(userSettings, eq(userSettings.newWordOverride, 2))).toBeDefined();
    });
  });
});
