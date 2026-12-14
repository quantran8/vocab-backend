import { eq, sql } from 'drizzle-orm';
import { NEW_ITEM_KIND, ORGANIZED_BY, SENSE_TIER, TEMPLATE } from '../src/common/constants/domain';
import { POLICY } from '../src/config/policy';
import { collections, learningSessions, userMeaningProgress } from '../src/db/schema';
import { CAPS, createHarness, Harness, seedWord } from './support/app';
import { answers } from './support/driver';
import { seedSenses } from './support/senses';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => seedWord(i + from));
const { maxExpansionsPerSession, senseUnlockStabilityDays } = POLICY.wordProgress;

describe('new words and expansions', () => {
  let h: Harness;
  let auth: string;

  const api = (method: 'get' | 'post' | 'put', path: string) => h.http()[method](path).set('Authorization', `Bearer ${auth}`);
  const settings = (body: object) => api('put', '/v1/me/settings').send(body).expect(200);
  const plan = async (extra: object = {}) => (await api('post', '/v1/sessions/plan').send({ mode: 'daily', capabilities: CAPS, ...extra }).expect(200)).body;
  const commit = async (p: Json) => (await api('post', `/v1/sessions/${p.sessionId}/commit`).send(answers(p)).expect(200)).body;
  const learnSteps = (p: Json) => p.steps.filter((s: Json) => s.type === 'learn');
  const learnedIds = async () => (await h.db.select({ id: userMeaningProgress.meaningId }).from(userMeaningProgress)).map((r) => r.id);
  const settle = () => h.db.update(userMeaningProgress).set({ stability: senseUnlockStabilityDays + 1 });
  const home = async () => (await api('get', '/v1/me/learn-home').expect(200)).body;

  async function onboard(n = 2) {
    const seeded = await h.seed('topic-a', words(n));
    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'B1' }).expect(200);
    await api('put', '/v1/me/scope').send({ collectionId: seeded.collectionId, topicIds: [seeded.topicId] }).expect(200);
    return seeded;
  }

  // "run" is known through its topic Meaning; its other senses are not in any topic.
  async function knowRun() {
    const seeded = await onboard();
    const run = await seedSenses(h, 'run', [
      { text: 'chạy', tier: SENSE_TIER.CORE, inTopic: true },
      { text: 'vận hành', tier: SENSE_TIER.COMMON },
      { text: 'điều khiển', tier: SENSE_TIER.PERIPHERAL },
    ], seeded.topicId);
    await settings({ dailyNewWordGoal: 5 });
    const first = await plan();
    expect(first.newWords).toMatchObject({ issued: 3, expansions: 0 });
    await commit(first);
    return { seeded, run };
  }

  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => {
    await h.reset();
    h.planner.setRng(Math.random);
    auth = await h.token('word-meaning-user');
  });

  it('expands a known Word only once it is settled, by tier, and never into a peripheral Meaning outside a topic', async () => {
    const { run } = await knowRun();
    h.clock.advance(1);
    // Home counts only what the plan would teach: the pool holds "vận hành", but "run" is not settled yet.
    expect((await home()).sessionSize.content).toMatchObject({ newWords: 0, expansions: 0 });
    expect((await plan()).newWords).toMatchObject({ issued: 0, expansions: 0, withheldReason: 'scope_exhausted' });

    await settle();
    expect((await home()).sessionSize.content).toMatchObject({ newWords: 0, expansions: 1 });
    await h.db.execute(sql`UPDATE words SET syllables = '["run"]'::jsonb WHERE lemma = 'run'`);
    const p = await plan();
    expect(p.newWords).toEqual({ requested: 5, issued: 0, expansions: 1, withheldReason: 'scope_exhausted' });
    const [step] = learnSteps(p);
    expect(step).toMatchObject({
      newItemKind: NEW_ITEM_KIND.EXPANSION,
      card: { meaningId: run.meaningIds[1], newItemKind: NEW_ITEM_KIND.EXPANSION, syllables: ['run'], knownMeanings: ['chạy'] },
    });
    // Its tasks carry the kind too, so the app can label them.
    const practice = p.steps.filter((s: Json) => s.phase === 'new_practice');
    expect(practice.length).toBeGreaterThan(0);
    expect(practice.every((s: Json) => s.newItemKind === NEW_ITEM_KIND.EXPANSION)).toBe(true);
    await commit(p);
    expect(await learnedIds()).toContain(run.meaningIds[1]);

    await settle();
    expect((await plan()).newWords).toMatchObject({ expansions: 0 });
  });

  it('teaches a roadmap Meaning of a known Word unsettled and with the toggle off', async () => {
    const { run } = await knowRun();
    await settings({ expandKnownWords: false });
    expect((await api('get', '/v1/me').expect(200)).body.settings.expandKnownWords).toBe(false);

    const added = await api('post', '/v1/custom-words').send({ meaningId: run.meaningIds[2] }).expect(201);
    expect(added.body).toEqual({ meaningId: run.meaningIds[2], added: true });
    expect(await home()).toMatchObject({ scope: { remainingExpansions: 1, remainingNewWords: 0 }, sessionSize: { content: { expansions: 1 } } });

    const p = await plan({ knownCheck: true });
    expect(p.newWords).toMatchObject({ issued: 0, expansions: 1 });
    const [step] = learnSteps(p);
    expect(step).toMatchObject({ newItemKind: NEW_ITEM_KIND.EXPANSION, card: { meaningId: run.meaningIds[2] }, knownCheckTaskId: expect.any(String) });
    expect(p.steps.find((s: Json) => s.task?.id === step.knownCheckTaskId)).toMatchObject({ phase: 'known_check', newItemKind: NEW_ITEM_KIND.EXPANSION });
    await commit(p);
    expect(await learnedIds()).toContain(run.meaningIds[2]);
  });

  it('the toggle off stops every other expansion', async () => {
    await knowRun();
    await settle();
    expect((await home()).scope.remainingExpansions).toBe(1);
    await settings({ expandKnownWords: false });
    expect((await home()).scope.remainingExpansions).toBe(0);
    expect((await plan()).newWords).toMatchObject({ expansions: 0 });
    await settings({ expandKnownWords: true });
    expect((await plan()).newWords).toMatchObject({ expansions: 1 });
  });

  it('skips expansions below the learner\'s level unless the learner adds them', async () => {
    const seeded = await onboard();
    const word = await seedSenses(h, 'level', [
      { text: 'gốc', tier: SENSE_TIER.CORE, inTopic: true },
      { text: 'dễ', tier: SENSE_TIER.CORE },
      { text: 'khó', tier: SENSE_TIER.COMMON, cefr: 'C1' },
    ], seeded.topicId);
    await settings({ dailyNewWordGoal: 5 });
    await commit(await plan());
    await settle();
    expect((await home()).scope.remainingExpansions).toBe(2);

    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'C1' }).expect(200);
    // A topic collection ignores the level; a level collection skips the easier expansion.
    expect((await home()).scope.remainingExpansions).toBe(2);
    await h.db.update(collections).set({ organizedBy: ORGANIZED_BY.LEVEL }).where(eq(collections.id, seeded.collectionId));
    expect((await home()).scope.remainingExpansions).toBe(1);
    const p = await plan();
    expect(learnSteps(p).map((s: Json) => s.card.meaningId)).toEqual([word.meaningIds[2]]);
    await commit(p);
    await settle();
    expect((await home()).scope.remainingExpansions).toBe(0);
    expect((await plan()).newWords).toMatchObject({ expansions: 0 });

    await api('post', '/v1/custom-words').send({ meaningId: word.meaningIds[1] }).expect(201);
    expect(learnSteps(await plan()).map((s: Json) => s.card.meaningId)).toEqual([word.meaningIds[1]]);
  });

  it('caps expansions per session, one Meaning per Word, core before common, and none in a review-only session', async () => {
    const seeded = await onboard(1);
    const polysemous = [];
    for (let i = 0; i < maxExpansionsPerSession + 1; i += 1) {
      polysemous.push(await seedSenses(h, `poly${String.fromCharCode(97 + i)}`, [
        { text: `gốc ${i}`, inTopic: true },
        { text: `thường ${i}`, tier: SENSE_TIER.COMMON },
        { text: `lõi ${i}`, tier: SENSE_TIER.CORE },
      ], seeded.topicId));
    }
    await settings({ dailyNewWordGoal: 10 });
    await commit(await plan());
    await settle();

    expect((await plan({ reviewOnly: true })).newWords).toMatchObject({ issued: 0, expansions: 0, withheldReason: 'review_only' });
    const p = await plan();
    expect(p.newWords).toMatchObject({ issued: 0, expansions: maxExpansionsPerSession });
    const cards = learnSteps(p).map((s: Json) => s.card);
    expect(new Set(cards.map((c: Json) => c.wordId)).size).toBe(maxExpansionsPerSession);
    expect(cards.every((c: Json) => c.meaning.startsWith('lõi'))).toBe(true);
    expect((await home()).scope.remainingExpansions).toBe(2 * polysemous.length);
  });

  it('a new Word in scope comes before expansions and both are issued together', async () => {
    const { seeded } = await knowRun();
    await seedSenses(h, 'walk', [{ text: 'đi bộ', inTopic: true }], seeded.topicId);
    await settle();
    expect((await home()).scope).toMatchObject({ remainingNewWords: 1, remainingExpansions: 1, remainingNewMeanings: 1 });
    const p = await plan();
    expect(p.newWords).toMatchObject({ issued: 1, expansions: 1, withheldReason: 'scope_limited' });
    expect(learnSteps(p).map((s: Json) => s.newItemKind)).toEqual([NEW_ITEM_KIND.NEW_WORD, NEW_ITEM_KIND.EXPANSION]);
  });

  it('never offers a sibling Meaning of the same Word as a distractor', async () => {
    const { run } = await knowRun();
    await settle();
    // Due, so the learned sense is reviewed in the session that teaches its sibling.
    h.clock.advance(24 * 60);
    const p = await plan();
    expect(p.newWords.expansions).toBe(1);
    const stored = (await h.first(learningSessions, eq(learningSessions.id, p.sessionId))).plan!;
    const runIds = new Set(run.meaningIds);
    const glosses = new Set(['chạy', 'vận hành', 'điều khiển']);
    const selects = stored.tasks.filter((t) => t.template === TEMPLATE.SELECT && t.targets.some((g) => runIds.has(g.meaningId ?? '')));
    expect(selects.length).toBeGreaterThan(2);
    for (const task of selects) {
      const payload = task.clientPayload as { prompt: { text?: string }; options: { id: number; text: string }[]; evaluation: { correctOptionId: number } };
      const wrong = payload.options.filter((o) => o.id !== payload.evaluation.correctOptionId).map((o) => o.text);
      expect(wrong.filter((text) => glosses.has(text) || text === 'run')).toEqual([]);
    }
  });

  it('splits the results between new words and expansions', async () => {
    const { seeded, run } = await knowRun();
    await seedSenses(h, 'walk', [{ text: 'đi bộ', inTopic: true }], seeded.topicId);
    await settle();
    const p = await plan();
    const { summary } = await commit(p);
    expect(summary.newWords).toMatchObject({ total: 2, expansions: 1 });
    const kinds = Object.fromEntries((summary.newWords.groups.smooth as Json[]).map((i) => [i.gloss, i.newItemKind]));
    expect(kinds).toEqual({ 'đi bộ': NEW_ITEM_KIND.NEW_WORD, 'vận hành': NEW_ITEM_KIND.EXPANSION });
    const row = await h.first(learningSessions, eq(learningSessions.id, p.sessionId));
    expect((row.result as Json).summary).toMatchObject({ newTotal: 2, newExpansions: 1 });
    expect(await learnedIds()).toContain(run.meaningIds[1]);
  });
});
