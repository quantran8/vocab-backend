import { eq } from 'drizzle-orm';
import { MEMORY_SIGNAL, SESSION_MODE, SESSION_STATUS } from '../src/common/constants/domain';
import { newId } from '../src/common/ids';
import { learningSessions, memoryObservations, puzzlePictures, puzzlePlacements, puzzleSets, weeklyGoalChanges } from '../src/db/schema';
import { CAPS, createHarness, Harness, seedWord } from './support/app';
import { answers } from './support/driver';

const words = (n: number) => Array.from({ length: n }, (_, i) => seedWord(i));
const DAY = 24;

// The harness clock starts on Monday 2026-11-02 03:00Z, 10:00 in the default Asia/Ho_Chi_Minh.
describe('year review', () => {
  let h: Harness;
  let auth: string;

  const api = (method: 'get' | 'post' | 'put', path: string) => h.http()[method](path).set('Authorization', `Bearer ${auth}`);
  const settings = (body: object) => api('put', '/v1/me/settings').send(body).expect(200);
  async function onboard(n: number) {
    const seeded = await h.seed('topic-a', words(n));
    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'B1' }).expect(200);
    await api('put', '/v1/me/scope').send({ collectionId: seeded.collectionId, topicIds: [seeded.topicId] }).expect(200);
    return seeded;
  }
  const plan = async (mode: string = SESSION_MODE.DAILY) =>
    (await api('post', '/v1/sessions/plan').send({ mode, capabilities: CAPS }).expect(200)).body;
  const learn = async (goal: number) => {
    await settings({ dailyNewWordGoal: goal });
    const p = await plan();
    await api('post', `/v1/sessions/${p.sessionId}/commit`).send(answers(p)).expect(200);
    return p;
  };
  const practice = async () => {
    const p = await plan(SESSION_MODE.RANDOM_PRACTICE);
    await api('post', `/v1/sessions/${p.sessionId}/commit`).send(answers(p)).expect(200);
  };
  const review = async (year?: number) => (await api('get', `/v1/me/year-review${year ? `?year=${year}` : ''}`).expect(200)).body;
  const toDecember = () => h.clock.advance(29 * DAY);

  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => {
    await h.reset();
    auth = await h.token('year-user');
  });

  it('is out of season in November and has no year without a study day', async () => {
    await onboard(2);
    await learn(2);
    expect(await review()).toMatchObject({ season: null, years: [], review: null });
    expect((await review(2026)).review).toBeNull();
    h.clock.advance(-60 * DAY);
    expect(await review()).toMatchObject({ season: null, years: [], review: null });
  });

  it('opens on 1 December with the closed period, and the shortest set of pages', async () => {
    const seeded = await onboard(3);
    await learn(2);
    toDecember();
    const body = await review();
    expect(body).toMatchObject({ today: '2026-12-01', season: { year: 2026 }, years: [{ year: 2026, edition: '2026', activeDays: 1, newWords: 2 }] });
    expect(body.review).toMatchObject({ year: 2026, edition: '2026', complete: true, period: { start: '2025-12-01', end: '2026-11-30' } });
    const { pages } = body.review;
    expect(pages.opening).toEqual({ firstStudyDay: '2026-11-02' });
    expect(pages.vocabulary).toMatchObject({ newWords: 2, newMeanings: 2, newMeaningsOfKnownWords: 0, peakMonth: { month: '2026-11', newWords: 2 } });
    expect(pages.vocabulary.months.map((m: { month: string }) => m.month)).toEqual(['2025-12', '2026-01', '2026-02', '2026-03',
      '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(pages.firstAndLatestWord).toMatchObject({ first: { learnedOn: '2026-11-02' }, latest: { learnedOn: '2026-11-02' }, wordsBetween: 0 });
    expect(pages.firstAndLatestWord.first.meaningText).toEqual(expect.any(String));
    expect(pages.topics).toMatchObject({ topicCount: 1, top: [{ topicId: seeded.topicId, count: 2 }], others: null, finished: [] });
    expect(pages.rhythm).toMatchObject({ activeDays: 1, studySessions: 1, peakDay: { date: '2026-11-02', sessions: 1 }, studiedWeeks: 1 });
    expect(pages).toMatchObject({ comeback: null, reviews: null, studyHours: null, speaking: null, puzzle: null });
  });

  it('never changes once open: December counts toward the next year', async () => {
    await onboard(4);
    await learn(1);
    toDecember(); // 2026-12-01
    const before = (await review()).review;
    await learn(2);
    const after = await review(2026);
    expect(after.review.pages.vocabulary.newWords).toBe(before.pages.vocabulary.newWords);
    expect(after.review.pages.rhythm.activeDays).toBe(before.pages.rhythm.activeDays);
    expect(after.years).toEqual([{ year: 2026, edition: '2026', activeDays: 1, newWords: 1 }]);
    h.clock.advance(366 * DAY); // 2027-12-02: the 2027 set holds the December 2026 words
    const next = (await review()).review;
    expect(next).toMatchObject({ year: 2027, period: { start: '2026-12-01', end: '2027-11-30' } });
    expect(next.pages.vocabulary.months[0]).toEqual({ month: '2026-12', newWords: 2 });
    expect(next.pages.opening).toEqual({ firstStudyDay: '2026-12-01' });
  });

  it('reads the closed year all of January, and past years from the album after', async () => {
    await onboard(2);
    await learn(1);
    h.clock.advance(80 * DAY); // 2027-01-21
    const january = await review();
    expect(january).toMatchObject({ season: { year: 2026 }, review: { year: 2026, complete: true } });
    h.clock.advance(20 * DAY); // February
    expect(await review()).toMatchObject({ season: null, review: null, years: [{ year: 2026 }] });
    expect((await review(2026)).review).toMatchObject({ year: 2026 });
    expect((await review(2027)).review).toBeNull();
  });

  it('finds the comeback word: forgotten twice, then remembered', async () => {
    const seeded = await onboard(2);
    const first = await learn(2);
    const [session] = await h.db.select().from(learningSessions).where(eq(learningSessions.id, first.sessionId));
    const at = (days: number) => new Date(session.committedAt!.getTime() + days * DAY * 3600_000);
    const extra = [1, 2, 3, 4].map((d) => ({ ...session, id: newId(), mode: SESSION_MODE.CHECKPOINT_CHALLENGE, issuedAt: at(d), expiresAt: at(d + 1), committedAt: at(d) }));
    await h.db.insert(learningSessions).values(extra);
    const observe = (i: number, meaningId: string, signal: (typeof MEMORY_SIGNAL)[keyof typeof MEMORY_SIGNAL]) =>
      ({ sessionId: extra[i].id, userId: session.userId, meaningId, signal, observedAt: extra[i].committedAt! });
    const [m1, m2] = seeded.meaningIds;
    await h.db.insert(memoryObservations).values([
      observe(0, m1, MEMORY_SIGNAL.FAILED_RECALL), observe(1, m1, MEMORY_SIGNAL.FAILED_RECOGNITION), observe(2, m1, MEMORY_SIGNAL.ASSISTED_RECALL),
      // Forgotten more often, but still forgotten last.
      observe(0, m2, MEMORY_SIGNAL.FAILED_RECALL), observe(1, m2, MEMORY_SIGNAL.FAILED_RECALL), observe(2, m2, MEMORY_SIGNAL.FAILED_RECALL),
    ]);
    toDecember();
    const { comeback } = (await review()).review.pages;
    expect(comeback).toMatchObject({ forgottenOn: ['2026-11-03', '2026-11-04'], rememberedOn: '2026-11-05' });
    expect(comeback.meaningText).toEqual(expect.any(String));
  });

  it('judges each week by the goal it had, and shows study hours from five sessions', async () => {
    await onboard(8);
    await settings({ weeklySessionGoal: 1 });
    await learn(1); // week of 11-02: 1 day, goal 1
    h.clock.advance(7 * DAY);
    await settings({ weeklySessionGoal: 3 });
    await practice(); // week of 11-09: 1 day, goal 3
    for (let i = 0; i < 3; i++) await practice();
    expect(await h.db.select({ fromGoal: weeklyGoalChanges.fromGoal, toGoal: weeklyGoalChanges.toGoal }).from(weeklyGoalChanges))
      .toEqual([{ fromGoal: 7, toGoal: 1 }, { fromGoal: 1, toGoal: 3 }]);
    h.clock.advance(22 * DAY);
    const { rhythm, studyHours, reviews } = (await review()).review.pages;
    expect(rhythm.weeks).toEqual([
      { weekStart: '2026-11-02', activeDays: 1, goal: 1, reached: true },
      { weekStart: '2026-11-09', activeDays: 1, goal: 3, reached: false },
    ]);
    expect(rhythm.goalWeeks).toEqual({ reached: 1, total: 4 });
    expect(studyHours).toMatchObject({ sessions: 5, topDayPart: { dayPart: 'morning', sessions: 5, percent: 100 }, peakStartHour: 10 });
    expect(reviews).toMatchObject({ reviewedWords: 1 });
  });

  it('counts puzzle pieces placed and pictures completed in the year', async () => {
    await onboard(2);
    const p = await learn(1);
    const [session] = await h.db.select().from(learningSessions).where(eq(learningSessions.status, SESSION_STATUS.COMMITTED));
    expect(session.id).toBe(p.sessionId);
    const now = h.clock.now();
    await h.db.insert(puzzleSets).values({ id: 'set-2026', releasedOn: '2026-01-01', createdAt: now, updatedAt: now });
    await h.db.insert(puzzlePictures).values([1, 2].map((picture) => ({
      setId: 'set-2026', picture, pieces: 5, pieceOrder: [0, 1, 2, 3, 4], imageUrl: `https://img/${picture}.png`, names: { en: `Pic ${picture}` },
    })));
    await h.db.insert(puzzlePlacements).values([
      ...[0, 1, 2, 3, 4].map((piece) => ({ userId: session.userId, setId: 'set-2026', picture: 1, piece, placedAt: now })),
      { userId: session.userId, setId: 'set-2026', picture: 2, piece: 0, placedAt: now },
    ]);
    toDecember();
    expect((await review()).review.pages.puzzle).toEqual({
      piecesPlaced: 6, completedPictures: 1,
      pictures: [{ setId: 'set-2026', picture: 1, imageUrl: 'https://img/1.png', names: { en: 'Pic 1' }, completedOn: '2026-11-02' }],
    });
  });

  it('serves the same review until the learner\'s local midnight', async () => {
    await onboard(4);
    await learn(1);
    toDecember();
    expect((await review()).review.pages.vocabulary.newWords).toBe(1);
    const cached = await h.countQueries(() => review());
    expect(cached.result.review.pages.vocabulary.newWords).toBe(1);
    const fresh = await h.countQueries(async () => { h.clock.advance(DAY); return review(); });
    expect(cached.queries).toBeLessThan(fresh.queries);
  });
});
