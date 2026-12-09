import { eq } from 'drizzle-orm';
import { ORGANIZED_BY } from '../src/common/constants/domain';
import { collections, topics, userMeaningProgress } from '../src/db/schema';
import { CAPS, createHarness, Harness, seedWord } from './support/app';
import { answers } from './support/driver';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const words = (n: number, from = 0, overrides = {}) => Array.from({ length: n }, (_, i) => seedWord(i + from, overrides));

describe('scope and level (ios_app docs/scope-and-level-proposal.md)', () => {
  let h: Harness;
  let auth: string;

  const api = (method: 'get' | 'post' | 'put', path: string, token = auth) => h.http()[method](path).set('Authorization', `Bearer ${token}`);
  const scope = (body: object) => api('put', '/v1/me/scope').send(body);
  const goal = (n: number) => api('put', '/v1/me/settings').send({ dailyNewWordGoal: n }).expect(200);
  const level = (proficiencyLevel: string) => api('put', '/v1/me/levels').send({ proficiencyLevel }).expect(200);
  const plan = async (extra: object = {}) => (await api('post', '/v1/sessions/plan').send({ mode: 'daily', capabilities: CAPS, ...extra }).expect(200)).body;
  const commit = async (p: Json, body: object = answers(p)) => (await api('post', `/v1/sessions/${p.sessionId}/commit`).send(body).expect(200)).body;
  const home = async () => (await api('get', '/v1/me/learn-home').expect(200)).body;
  const taught = (p: Json) => p.steps.filter((s: Json) => s.type === 'learn').map((s: Json) => s.card.meaningId).sort();
  const sorted = (ids: string[]) => [...ids].sort();

  /** Two topics in one collection: `b` is seeded on its own, then moved into `a`'s collection. */
  async function twoTopics(aWords = words(3), bWords = words(3, 10)) {
    const a = await h.seed('topic-a', aWords);
    const b = await h.seed('topic-b', bWords);
    await h.db.update(topics).set({ collectionId: a.collectionId }).where(eq(topics.id, b.topicId));
    return { collectionId: a.collectionId, a, b };
  }
  const asLevel = (collectionId: string) => h.db.update(collections).set({ organizedBy: ORGANIZED_BY.LEVEL }).where(eq(collections.id, collectionId));

  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => {
    await h.reset();
    auth = await h.token('user-1');
    await level('B1');
  });

  describe('a level collection', () => {
    it('takes the whole collection as scope and only priority topics as a choice', async () => {
      const { collectionId, a, b } = await twoTopics();
      await asLevel(collectionId);
      expect((await scope({ collectionId, topicIds: [a.topicId] }).expect(400)).body.code).toBe('VALIDATION_FAILED');
      expect((await scope({ collectionId, sequential: true }).expect(400)).body.code).toBe('VALIDATION_FAILED');

      const saved = (await scope({ collectionId }).expect(200)).body;
      expect(saved).toEqual({ collectionId, organizedBy: ORGANIZED_BY.LEVEL, topicIds: [], priorityTopicIds: [], sequential: false });
      expect((await api('get', '/v1/me').expect(200)).body.scope).toEqual(saved);
      expect((await home()).scope).toMatchObject({ organizedBy: ORGANIZED_BY.LEVEL, remainingNewWords: 6, sequence: null });

      await goal(6);
      expect(taught(await plan())).toEqual(sorted([...a.meaningIds, ...b.meaningIds]));
    });

    it('brings priority topics first, never filters, and says once when one is finished', async () => {
      const { collectionId, a, b } = await twoTopics();
      await asLevel(collectionId);
      await scope({ collectionId, priorityTopicIds: [b.topicId] }).expect(200);
      await goal(3);

      const first = await plan();
      expect(taught(first)).toEqual(sorted(b.meaningIds));
      expect((await commit(first)).scopeEvents.completedTopicIds).toEqual([b.topicId]);
      expect((await home()).scope).toMatchObject({ priorityTopicIds: [b.topicId], justCompletedTopicIds: [b.topicId] });

      // Once the priority topic is done, new words go on with the rest; planning the next Daily clears the notice.
      expect(taught(await plan())).toEqual(sorted(a.meaningIds));
      expect((await home()).scope.justCompletedTopicIds).toEqual([]);
    });

    it('orders by the level: at or above it first, while a topic collection orders by curated rank alone', async () => {
      const easy = seedWord(0, { cefrLevel: 'A1' });
      const hard = seedWord(1, { cefrLevel: 'C1' });
      const seeded = await h.seed('topic-a', [easy, hard]);
      await level('C1');
      await scope({ collectionId: seeded.collectionId, topicIds: [seeded.topicId] }).expect(200);
      await goal(1);
      expect(taught(await plan())).toEqual([seeded.meaningIds[0]]);

      await asLevel(seeded.collectionId);
      await scope({ collectionId: seeded.collectionId }).expect(200);
      expect(taught(await plan())).toEqual([seeded.meaningIds[1]]);
    });

    it('records the level and "I know this meaning" for the level-fit metrics', async () => {
      const seeded = await h.seed('topic-a', words(2));
      await asLevel(seeded.collectionId);
      await scope({ collectionId: seeded.collectionId }).expect(200);
      await goal(2);
      const p = await plan({ knownCheck: true });
      const [known] = p.steps.filter((s: Json) => s.type === 'learn');
      const dropped = new Set([known.knownCheckTaskId, ...known.skippableTaskIds]);
      const all = answers(p);
      await commit(p, {
        learnStepsCompleted: all.learnStepsCompleted.filter((id: string) => id !== known.id),
        taskResults: all.taskResults.filter((r: Json) => !dropped.has(r.taskId)),
        knownLearnSteps: [known.id],
      });

      const rows = await h.db.select({ level: userMeaningProgress.learnedLevel, known: userMeaningProgress.declaredKnown }).from(userMeaningProgress);
      expect(rows.map((r) => r.level)).toEqual(['B1', 'B1']);
      expect(rows.filter((r) => r.known)).toHaveLength(1);

      const admin = await h.token('admin-1', 'admin');
      const { body } = await api('get', '/admin/metrics/level-fit', admin).expect(200);
      expect(body.levels.find((l: Json) => l.level === 'B1')).toMatchObject({ learned: 2, declaredKnown: 1, declaredFirstReviews: 0 });
    });
  });

  describe('a topic collection', () => {
    it('needs topics, takes no priority, and ignores the level', async () => {
      const { collectionId, a } = await twoTopics();
      expect((await scope({ collectionId, topicIds: [] }).expect(400)).body.code).toBe('VALIDATION_FAILED');
      expect((await scope({ collectionId, topicIds: [a.topicId], priorityTopicIds: [a.topicId] }).expect(400)).body.code).toBe('VALIDATION_FAILED');
      await scope({ collectionId, topicIds: [a.topicId] }).expect(200);
      await goal(3);
      await commit(await plan());
      const rows = await h.db.select({ level: userMeaningProgress.learnedLevel }).from(userMeaningProgress);
      expect(rows.every((r) => r.level === null)).toBe(true);
    });

    it('learns topic by topic in the learner\'s order when sequential', async () => {
      const { collectionId, a, b } = await twoTopics();
      const saved = (await scope({ collectionId, topicIds: [b.topicId, a.topicId], sequential: true }).expect(200)).body;
      expect(saved).toMatchObject({ organizedBy: ORGANIZED_BY.TOPIC, topicIds: [b.topicId, a.topicId], sequential: true });
      expect((await api('get', '/v1/me').expect(200)).body.scope.topicIds).toEqual([b.topicId, a.topicId]);
      expect((await home()).scope.sequence).toEqual({ currentTopicId: b.topicId, nextTopicId: a.topicId });

      await goal(2);
      const first = await plan();
      expect(taught(first).every((id: string) => b.meaningIds.includes(id))).toBe(true);
      await commit(first);

      // One word of b is left: the session finishes b, then moves on to a without asking.
      const second = await plan();
      expect(taught(second).filter((id: string) => b.meaningIds.includes(id))).toHaveLength(1);
      expect(taught(second).filter((id: string) => a.meaningIds.includes(id))).toHaveLength(1);
      await commit(second);
      expect((await home()).scope).toMatchObject({ justCompletedTopicIds: [b.topicId], sequence: { currentTopicId: a.topicId, nextTopicId: null } });
    });
  });

  describe('catalog', () => {
    it('counts words learned per collection, topic and level for the signed-in learner', async () => {
      const { collectionId, b } = await twoTopics();
      await asLevel(collectionId);
      await scope({ collectionId, priorityTopicIds: [b.topicId] }).expect(200);
      await goal(3);
      await commit(await plan());

      const { body } = await api('get', '/v1/catalog/collections').expect(200);
      const collection = body.collections.find((c: Json) => c.id === collectionId);
      expect(collection).toMatchObject({ organizedBy: ORGANIZED_BY.LEVEL, totalWords: 6, learnedWords: 3, levelRange: { from: 'B1', to: 'B1' } });
      expect(collection.levels).toEqual([expect.objectContaining({ level: 'B1', totalWords: 6, learnedWords: 3, topicCount: 2 })]);
      const topicB = collection.topics.find((t: Json) => t.id === b.topicId);
      expect(topicB).toMatchObject({ totalWords: 3, learnedWords: 3, lastLearnedAt: expect.any(String) });

      // Word detail shows each Meaning's level in every collection.
      const word = (await api('get', `/v1/words/${b.wordIds[0]}`).expect(200)).body;
      expect(word.meanings[0].meaning).toMatchObject({ cefrLevel: 'B1' });
    });
  });
});
