import { eq } from 'drizzle-orm';
import { POLICY } from '../src/config/policy';
import { learningSessions, userLearningPace } from '../src/db/schema';
import { CAPS, createHarness, Harness, seedWord } from './support/app';
import { answers, correctEvents, learnIds } from './support/driver';

const words = (n: number) => Array.from({ length: n }, (_, i) => seedWord(i));
// Every event 3 s after its task appeared.
const timed = (plan: object) => answers(plan, { override: (task) => correctEvents(task).map((e) => ({ ...e, elapsedMs: 3000 })) });

describe('learning pace (docs/adaptive-pacing.md)', () => {
  let h: Harness;
  let auth: string;

  const api = (method: 'get' | 'post' | 'put', path: string, token = auth) =>
    h.http()[method](path).set('Authorization', `Bearer ${token}`);
  const settings = (body: object) => api('put', '/v1/me/settings').send(body).expect(200);
  const plan = async (extra: object = {}) =>
    (await api('post', '/v1/sessions/plan').send({ mode: 'daily', capabilities: CAPS, ...extra }).expect(200)).body;
  const commit = (p: { sessionId: string }, body: object) => api('post', `/v1/sessions/${p.sessionId}/commit`).send(body);
  const feedback = (sessionId: string, load: string, token = auth) => api('post', `/v1/sessions/${sessionId}/feedback`, token).send({ load });
  const home = async () => (await api('get', '/v1/me/learn-home').expect(200)).body;
  const stored = async () => (await h.db.select().from(userLearningPace))[0];

  async function onboard(n: number) {
    const seeded = await h.seed('topic-a', words(n));
    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'B1' }).expect(200);
    await api('put', '/v1/me/scope').send({ collectionId: seeded.collectionId, topicIds: [seeded.topicId] }).expect(200);
  }

  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => {
    await h.reset();
    h.planner.setRng(Math.random);
    auth = await h.token('user-1');
  });

  describe('recording', () => {
    it('a Daily commit folds its times and recall in; a retry does not count twice', async () => {
      await onboard(20);
      await settings({ dailyNewWordGoal: 3 });
      const first = await plan();
      const body = timed(first);
      await commit(first, body).expect(200);
      const learned = await stored();
      expect(learned).toMatchObject({ newCount: 3, reviewCount: 0, recallAttempts: 0, loadFactor: 1, policyVersion: POLICY.pace.version });
      expect(learned.newMs).toBeGreaterThan(0);

      await commit(first, body).expect(200);
      expect(await stored()).toEqual(learned);

      h.clock.advance(24 * 30);
      const review = await plan({ reviewOnly: true });
      await commit(review, timed(review)).expect(200);
      const after = await stored();
      expect(after.reviewCount).toBe(3);
      expect(after.recallAttempts).toBe(3);
      expect(after.recallHits).toBe(3);
      // The new-item sums were not measured again, so they keep their value.
      expect(after).toMatchObject({ newMs: learned.newMs, newCount: learned.newCount });
    });

    it('without elapsedMs only recall is recorded', async () => {
      await onboard(20);
      await settings({ dailyNewWordGoal: 3 });
      const p = await plan();
      await commit(p, answers(p)).expect(200);
      expect(await stored()).toMatchObject({ newMs: 0, newCount: 0 });
    });

    it('practice sessions leave the pace alone', async () => {
      await onboard(20);
      await settings({ dailyNewWordGoal: 5 });
      const daily = await plan();
      await commit(daily, answers(daily)).expect(200);
      const before = await stored();
      const practice = (await api('post', '/v1/sessions/plan').send({ mode: 'random_practice', capabilities: CAPS }).expect(200)).body;
      await commit(practice, timed(practice)).expect(200);
      expect(await stored()).toEqual(before);
    });
  });

  describe('feedback', () => {
    async function committedDaily() {
      await onboard(20);
      await settings({ dailyNewWordGoal: 3 });
      const p = await plan();
      await commit(p, answers(p)).expect(200);
      return p.sessionId as string;
    }

    it('the first answer scales the load factor once; a later one changes nothing', async () => {
      const sessionId = await committedDaily();
      expect((await feedback(sessionId, 'heavy').expect(200)).body).toEqual({ sessionId, load: 'heavy' });
      expect((await stored()).loadFactor).toBeCloseTo(POLICY.pace.loadStep.heavy);
      expect((await feedback(sessionId, 'light').expect(200)).body).toEqual({ sessionId, load: 'heavy' });
      expect((await stored()).loadFactor).toBeCloseTo(POLICY.pace.loadStep.heavy);
      expect((await h.first(learningSessions, eq(learningSessions.id, sessionId))).perceivedLoad).toBe('heavy');
    });

    it('stays within the bounds', async () => {
      await committedDaily();
      for (let i = 0; i < 12; i += 1) {
        const p = await plan();
        if (!p.sessionId) break;
        await commit(p, answers(p)).expect(200);
        await feedback(p.sessionId, 'heavy').expect(200);
      }
      expect((await stored()).loadFactor).toBeGreaterThanOrEqual(POLICY.pace.loadFactor.min);
    });

    it('rejects sessions it does not apply to', async () => {
      const sessionId = await committedDaily();
      await feedback(sessionId, 'meh').expect(400);
      await feedback(sessionId, 'heavy', await h.token('user-2')).expect(403);
      await feedback('01a00000-0000-7000-8000-000000000000', 'heavy').expect(404);
      const open = await plan();
      expect((await feedback(open.sessionId, 'heavy').expect(409)).body.code).toBe('SESSION_NOT_COMMITTED');
      await commit(open, answers(open)).expect(200);
      const practice = (await api('post', '/v1/sessions/plan').send({ mode: 'random_practice', capabilities: CAPS }).expect(200)).body;
      await commit(practice, answers(practice)).expect(200);
      await feedback(practice.sessionId, 'heavy').expect(422);
      expect((await stored()).loadFactor).toBe(1);
    });

    it('a heavy session makes the next auto session lighter', async () => {
      await onboard(60);
      await settings({ dailyNewWordGoal: 30 });
      const p = await plan();
      await commit(p, answers(p)).expect(200);
      h.clock.advance(24 * 365);
      await settings({ sessionMinutes: 5 });
      const before = (await home()).sessionSize.content;
      await feedback(p.sessionId, 'heavy').expect(200);
      const after = (await home()).sessionSize.content;
      expect(after.reviews).toBeLessThan(before.reviews);
      expect((await plan()).reviewWords).toHaveLength(after.reviews);
    });
  });

  describe('asking how heavy it felt', () => {
    const daily = async () => {
      const p = await plan();
      return { p, body: (await commit(p, answers(p)).expect(200)).body };
    };

    it('auto mode asks on the second Daily at a length, once a week, and records it', async () => {
      await onboard(40);
      await settings({ sessionMinutes: 10 });
      expect((await daily()).body.loadFeedback).toBeNull();
      const second = await daily();
      expect(second.body.loadFeedback).toEqual({ ask: true, reason: 'calibration' });
      expect((await h.first(learningSessions, eq(learningSessions.id, second.p.sessionId))).loadAskedAt).not.toBeNull();
      expect((await commit(second.p, answers(second.p)).expect(200)).body).toEqual(second.body);
      expect((await daily()).body.loadFeedback).toBeNull();
    });

    it('a Daily left unfinished makes the next one ask', async () => {
      await onboard(40);
      await settings({ sessionMinutes: 10 });
      await daily();
      await plan();
      expect((await daily()).body.loadFeedback).toEqual({ ask: true, reason: 'abandoned' });
    });

    it('fixed mode and practice never ask', async () => {
      await onboard(40);
      await settings({ dailyNewWordGoal: 3 });
      await daily();
      expect((await daily()).body.loadFeedback).toBeNull();
      const practice = (await api('post', '/v1/sessions/plan').send({ mode: 'random_practice', capabilities: CAPS }).expect(200)).body;
      expect((await commit(practice, answers(practice)).expect(200)).body).not.toHaveProperty('loadFeedback');
    });
  });

  describe('sizing', () => {
    it('learn-home reports the pace and what it allows', async () => {
      await onboard(20);
      await settings({ sessionMinutes: 10 });
      expect((await home()).pace).toEqual({
        reason: 'steady', suggestedNewPerSession: expect.any(Number), upcomingDue: 0,
        recallRate: POLICY.fsrs.desiredRetention, sessionsPerWeek: 7, loadFactor: 1,
      });
    });

    it('fixed mode keeps the goal; auto-balance caps it at the pace while catching up', async () => {
      await onboard(60);
      await settings({ dailyNewWordGoal: 30 });
      const p = await plan();
      await commit(p, answers(p)).expect(200);
      h.clock.advance(24 * 365);
      await settings({ dailyNewWordGoal: 10 });
      expect((await home()).reviewLoad).toMatchObject({ effectiveNewPerSession: 10, newWordReason: 'goal' });
      expect((await home()).pace).toMatchObject({ reason: 'catching_up', suggestedNewPerSession: POLICY.sessionBudget.minNewItems });

      await settings({ autoBalanceNewWords: true });
      expect((await home()).reviewLoad).toMatchObject({ effectiveNewPerSession: POLICY.sessionBudget.minNewItems, newWordReason: 'auto_balanced' });
      expect(learnIds(await plan())).toHaveLength(POLICY.sessionBudget.minNewItems);
    });
  });
});
