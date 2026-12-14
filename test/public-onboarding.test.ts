import { eq } from 'drizzle-orm';
import { appUsers, collections, topicMeanings, userSettings } from '../src/db/schema';
import { CEFR_LEVELS, ORGANIZED_BY } from '../src/common/constants/domain';
import { POLICY } from '../src/config/policy';
import { createHarness, Harness, seedWord } from './support/app';

type Question = { id: string; correctOptionId: string; prompt: { text: string }; options: { id: string; text: string }[] };

const PER_LEVEL = POLICY.placement.questionsPerLevel;
const WORDS_PER_LEVEL = PER_LEVEL;

describe('onboarding before sign-up', () => {
  let h: Harness;
  const text = new Map<string, string>();
  const levelOf = new Map<string, string>();
  let seeded: { collectionId: string; topicId: string };

  const getTest = async (query = ''): Promise<Question[]> => (await h.http().get(`/v1/public/placement-test${query}`).expect(200)).body.questions;
  const correctOption = (q: Question) => q.options.find((o) => o.text === text.get(q.prompt.text))!.id;
  const wrongOption = (q: Question) => q.options.find((o) => o.text !== text.get(q.prompt.text))!.id;

  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => {
    await h.reset();
    text.clear();
    levelOf.clear();
    const words = CEFR_LEVELS.flatMap((cefrLevel, l) =>
      Array.from({ length: WORDS_PER_LEVEL }, (_, i) => seedWord(l * WORDS_PER_LEVEL + i, { cefrLevel, meaningText: `nghĩa ${cefrLevel} ${i}` })),
    );
    for (const word of words) {
      text.set(word.lemma, word.meaningText);
      levelOf.set(word.lemma, word.cefrLevel);
    }
    seeded = await h.seed('placement', words);
  });

  describe('placement test', () => {
    it('serves the test without a token and creates no user', async () => {
      const questions = await getTest();
      expect(questions).toHaveLength(PER_LEVEL * CEFR_LEVELS.length);
      expect(questions.every((q) => q.correctOptionId === correctOption(q))).toBe(true);
      expect(await h.count(appUsers)).toBe(0);
    });

    it('scores the answers without saving anything', async () => {
      const questions = await getTest();
      const answers = questions.map((q) => {
        const known = ['A1', 'A2'].includes(levelOf.get(q.prompt.text)!);
        return { questionId: q.id, optionId: known ? correctOption(q) : wrongOption(q) };
      });
      const { body } = await h.http().post('/v1/public/placement-test/score').send({ answers }).expect(200);
      expect(body).toEqual({ proficiencyLevel: 'A2', correctCount: PER_LEVEL * 2, totalCount: questions.length });
      expect(await h.count(appUsers)).toBe(0);
      expect(await h.count(userSettings)).toBe(0);
    });

    it('rejects an unsupported explanation locale and unknown questions', async () => {
      await h.http().get('/v1/public/placement-test?explanationLocale=xx-XX').expect(400);
      await h.http().post('/v1/public/placement-test/score')
        .send({ answers: [{ questionId: '01a18d69-b8c8-7699-b121-735a85b63537', optionId: null }] }).expect(400);
    });
  });

  describe('catalog', () => {
    it('lists published content without progress and creates no user', async () => {
      const { body } = await h.http().get('/v1/public/catalog/collections?locale=vi-VN').expect(200);
      const collection = body.collections.find((c: { id: string }) => c.id === seeded.collectionId);
      const total = CEFR_LEVELS.length * WORDS_PER_LEVEL;
      expect(collection).toMatchObject({
        color: null, description: null, organizedBy: ORGANIZED_BY.TOPIC, totalWords: total, totalMeanings: total, levelRange: null, levels: [],
      });
      expect(collection).not.toHaveProperty('learnedWords');
      expect(collection.topics[0]).toMatchObject({ id: seeded.topicId, iosIcon: null, color: null, totalWords: total });
      expect(collection.topics[0]).not.toHaveProperty('lastLearnedAt');
      expect(body.freeLimits).toEqual({ maxTopics: 9999 });
      expect(await h.count(appUsers)).toBe(0);
    });

    it('splits a level collection by level, each with the topics that have words there', async () => {
      await h.db.update(collections).set({ organizedBy: ORGANIZED_BY.LEVEL }).where(eq(collections.id, seeded.collectionId));
      const { body } = await h.http().get('/v1/public/catalog/collections').expect(200);
      const collection = body.collections.find((c: { id: string }) => c.id === seeded.collectionId);
      expect(collection).toMatchObject({ organizedBy: ORGANIZED_BY.LEVEL, levelRange: { from: 'A1', to: 'C2' }, unleveledWords: 0 });
      expect(collection.levels.map((l: { level: string; totalWords: number; topicCount: number }) => [l.level, l.totalWords, l.topicCount]))
        .toEqual(CEFR_LEVELS.map((level) => [level, WORDS_PER_LEVEL, 1]));
      // Too few words in the level to call the topic typical of it.
      expect(collection.levels[0]).toMatchObject({ featuredTopicIds: [], topics: [{ topicId: seeded.topicId, totalWords: WORDS_PER_LEVEL }] });
    });

    it('counts the distinct words of some topics', async () => {
      const { body } = await h.http().get(`/v1/public/catalog/collections/${seeded.collectionId}/word-count?topicIds=${seeded.topicId}`).expect(200);
      expect(body).toEqual({ totalWords: CEFR_LEVELS.length * WORDS_PER_LEVEL });
      await h.http().get(`/v1/public/catalog/collections/${seeded.collectionId}/word-count?topicIds=nope`).expect(400);
    });

    it('caches the totals per locale and reads them again once they expire', async () => {
      const total = async () => {
        const { result, queries } = await h.countQueries(() => h.http().get('/v1/public/catalog/collections').expect(200));
        return { words: result.body.collections.find((c: { id: string }) => c.id === seeded.collectionId).totalWords, queries };
      };
      const first = await total();
      const [dropped] = await h.db.select({ meaningId: topicMeanings.meaningId }).from(topicMeanings).limit(1);
      await h.db.delete(topicMeanings).where(eq(topicMeanings.meaningId, dropped.meaningId));
      expect(await total()).toEqual({ words: first.words, queries: first.queries - 1 });
      h.clock.advance(1);
      expect(await total()).toEqual({ words: first.words - 1, queries: first.queries });
    });

    it('falls back to the default locale like a signed-in learner', async () => {
      const fallback = (await h.http().get('/v1/public/catalog/collections?locale=fr-FR').expect(200)).body;
      const viVN = (await h.http().get('/v1/public/catalog/collections').expect(200)).body;
      expect(fallback).toEqual(viVN);
    });
  });

  describe('rate limit', () => {
    it('refuses public requests over the limit per IP until the window resets', async () => {
      const { max, windowSeconds } = POLICY.rateLimit.public;
      for (let i = 0; i < max; i++) await h.http().get('/v1/public/catalog/collections').expect(200);
      const refused = await h.http().get('/v1/public/placement-test').expect(429);
      expect(refused.body).toMatchObject({ code: 'RATE_LIMITED', details: { retryAfterSeconds: windowSeconds } });
      expect(refused.headers['retry-after']).toBe(String(windowSeconds));
      h.clock.advance(windowSeconds / 3600);
      await h.http().get('/v1/public/catalog/collections').expect(200);
    });

    it('limits sign-in attempts but not token refresh', async () => {
      const { max } = POLICY.rateLimit.auth;
      const login = () => h.http().post('/v1/auth/login').send({ email: 'a@example.com', password: 'wrong-password1' });
      for (let i = 0; i < max; i++) await login().expect(401);
      await login().expect(429);
      for (let i = 0; i < max + 1; i++) await h.http().post('/v1/auth/refresh').send({ refreshToken: 'refresh-a@example.com' }).expect(200);
    });

    it('keeps signed-in routes unlimited', async () => {
      const auth = await h.token('limit-user');
      for (let i = 0; i < POLICY.rateLimit.public.max + 1; i++) {
        await h.http().get('/v1/catalog/collections').set('Authorization', `Bearer ${auth}`).expect(200);
      }
    });
  });
});
