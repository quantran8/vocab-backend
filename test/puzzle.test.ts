import { and, eq, sql } from 'drizzle-orm';
import { APP_LANGUAGES, PUZZLE_KIND } from '../src/common/constants/domain';
import { AppConfig } from '../src/config/app-config';
import { POLICY } from '../src/config/policy';
import {
  learningPointAwards, learningSessions, puzzleAttempts, puzzlePictures, puzzlePlacements, puzzleSets, puzzleTurns, puzzleWords, userEntitlements, userMeaningProgress, userSpeakingProgress, wordMisspellings,
} from '../src/db/schema';
import { MaintenanceService } from '../src/modules/maintenance/services/maintenance.service';
import { CAPS, createHarness, Harness, seedWord } from './support/app';
import { answers } from './support/driver';

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const DAY = 24;
const ORDER = [3, 2, 4, 0, 1];
const PICTURES_PER_SET = 12;
const PIECES_PER_SET = PICTURES_PER_SET * ORDER.length;
const names = Object.fromEntries(APP_LANGUAGES.map((l) => [l, `name ${l}`]));
/** Nine letters, three syllables; the last four letters differ. */
const lemmaOf = (i: number) => `ba${'cdfghklmnp'[i % 10]}orin${'aeiou'[Math.floor(i / 10)]}${'bcdfghjklm'[i % 10]}`;

describe('Puzzle challenge', () => {
  let h: Harness;
  let auth: string;
  let config: { puzzleChallengeEnabled: boolean; puzzleStudyDaysPerTurn: number; adEverySessions: number };

  const api = (method: 'get' | 'post' | 'put' | 'delete', path: string, token = auth) => h.http()[method](path).set('Authorization', `Bearer ${token}`);
  const overview = async (token = auth): Promise<Json> => (await api('get', '/v1/me/puzzle', token).expect(200)).body;
  const openTurn = (token = auth) => api('post', '/v1/puzzle/turns', token).send({});
  const replay = (turnId: string, body: object = { grant: 'ad' }) => api('post', `/v1/puzzle/turns/${turnId}/replay`).send(body);
  const commit = (attemptId: string, body: object) => api('post', `/v1/puzzle/attempts/${attemptId}/commit`).send(body);
  const place = (body: object) => api('post', '/v1/puzzle/placements').send(body);

  /** A released set of twelve 5-piece pictures. */
  async function release(id: string, releasedOn: string) {
    await h.db.insert(puzzleSets).values({ id, releasedOn, createdAt: h.clock.current, updatedAt: h.clock.current });
    await h.db.insert(puzzlePictures).values(Array.from({ length: PICTURES_PER_SET }, (_, i) => (
      { setId: id, picture: i + 1, pieces: ORDER.length, pieceOrder: ORDER, imageUrl: `https://cdn.test/puzzle/${id}/${i + 1}.jpg`, names })));
  }
  async function onboard(n: number, { forms = true } = {}) {
    const seeded = await h.seed('topic-a', Array.from({ length: n }, (_, i) => {
      const lemma = lemmaOf(i);
      return seedWord(i, { lemma, example: `Use ${lemma} here.` });
    }));
    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'B1' }).expect(200);
    await api('put', '/v1/me/scope').send({ collectionId: seeded.collectionId, topicIds: [seeded.topicId] }).expect(200);
    if (!forms) return;
    await h.db.execute(sql`UPDATE words SET syllables = jsonb_build_array(substr(lemma, 1, 3), substr(lemma, 4, 3), substr(lemma, 7))`);
    await h.db.execute(sql`UPDATE pronunciations SET stressed_index = 1`);
    await h.db.insert(wordMisspellings).values(seeded.wordIds.flatMap((wordId, i) => {
      const l = lemmaOf(i);
      return [
        // Past the first syllable, which the wager leaves whole.
        { wordId, shown: `${l.slice(0, 3)}e${l.slice(4)}`, wrongIndex: 3, correctFix: 'o', decoys: ['a', 'u'] },
        { wordId, shown: `${l.slice(0, 5)}r${l.slice(5)}`, wrongIndex: 5, correctFix: '', decoys: ['l', 'n'] },
      ];
    }));
  }
  /** One Daily session with `n` new words. */
  async function learn(n: number) {
    await api('put', '/v1/me/settings').send({ dailyNewWordGoal: n }).expect(200);
    const plan = (await api('post', '/v1/sessions/plan').send({ mode: 'daily', capabilities: CAPS }).expect(200)).body;
    await api('post', `/v1/sessions/${plan.sessionId}/commit`).send(answers(plan)).expect(200);
  }

  /** Plays like the app, from the plan's start stage: `miss` of the first questions from stage `missFrom` on wrong, then the wager when asked to. */
  function play(set: Json, { miss = 0, missFrom = 0, wager = undefined as 'win' | 'lose' | undefined } = {}) {
    const events: Json[] = [];
    let left = miss;
    let hearts = set.rules.hearts;
    const add = (event: Json) => events.push({ seq: events.length + 1, ...event });
    let stageIndex = 0;
    const wrong = () => {
      if (left === 0 || stageIndex < missFrom) return false;
      left -= 1;
      hearts -= 1;
      return true;
    };
    const start = set.startSegment ? set.order.indexOf(set.startSegment) : 0;
    for (const [s, stage] of set.order.entries()) {
      stageIndex = s;
      if (s < start) continue;
      for (const [i, q] of set[stage].entries()) {
        if (hearts === 0) break;
        if (stage === 'stress') add({ type: 'stress', questionId: q.id, syllableIndex: wrong() ? (q.stressedIndex + 1) % 3 : q.stressedIndex });
        if (stage === 'spelling') add({ type: 'spelling', questionId: q.id, ...(wrong() ? { letterIndex: 0 } : { letterIndex: q.wrongIndex, fix: q.correctFix }) });
        if (stage === 'match') {
          while (hearts > 0 && set.match[i + 1] && wrong()) add({ type: 'match', wordQuestionId: q.id, meaningQuestionId: set.match[i + 1].id });
          if (hearts > 0) add({ type: 'match', wordQuestionId: q.id, meaningQuestionId: q.id });
        }
      }
    }
    if (hearts > 0 && set.wager) {
      add({ type: 'wager', accepted: wager !== undefined });
      // Saying the word is right without fixing it loses.
      if (wager === 'lose') add({ type: 'wager_word_done' });
      if (wager === 'win') {
        for (const e of set.wager.errors) add({ type: 'wager_letter', letterIndex: e.wrongIndex, fix: e.correctFix });
        add({ type: 'wager_word_done' });
        add({ type: 'wager_stress', syllableIndex: set.wager.stressedIndex });
      }
    }
    return { endedAt: h.clock.current.toISOString(), segmentSeconds: { match: 20 }, events };
  }
  const LOSE = { miss: POLICY.puzzle.hearts };
  async function playTurn(opts: Parameters<typeof play>[1] = {}) {
    const set = (await openTurn().expect(201)).body;
    return { set, ...(await commit(set.attemptId, play(set, opts)).expect(200)).body };
  }
  async function placeAll() {
    for (let o = await overview(); o.waitingPieces > 0; o = await overview()) {
      await place({ setId: o.set.id, picture: o.set.current.picture, piece: o.set.current.tray[0] }).expect(200);
    }
  }
  /** Two later study days, then back to `ready`. */
  async function studyTwoDays() {
    for (let day = 0; day < 2; day += 1) {
      h.clock.advance(DAY);
      await learn(1);
    }
  }
  /** Fills `count` pieces of a set directly, with a finished turn that won them. */
  async function fill(setId: string, count: number) {
    const { userId } = await h.first(puzzleTurns);
    await h.db.insert(puzzlePlacements).values(Array.from({ length: count }, (_, i) => (
      { userId, setId, picture: Math.floor(i / ORDER.length) + 1, piece: ORDER[i % ORDER.length], placedAt: h.clock.current })));
    // Keeps "won minus placed" at zero: two pieces per attempt at most.
    const [turn] = await h.db.select().from(puzzleTurns).orderBy(puzzleTurns.number).limit(1);
    const turns = Array.from({ length: Math.ceil(count / 2) }, (_, i) => ({ ...turn, id: crypto.randomUUID(), number: 1000 + i }));
    await h.db.insert(puzzleTurns).values(turns);
    await h.db.insert(puzzleAttempts).values(turns.map((t, i) => ({
      turnId: t.id, userId, kind: 'first' as const, status: 'committed' as const, policyVersion: 'x', issuedAt: h.clock.current, committedAt: h.clock.current,
      commitRequestSha256: 'x'.repeat(64), commitResponse: {}, outcome: 'wager_won' as const, pieces: Math.min(2, count - i * 2),
    })));
  }

  beforeAll(async () => {
    h = await createHarness({ freePlan: true });
    config = h.app.get(AppConfig) as never;
  });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => {
    await h.reset();
    auth = await h.token('user-1');
    Object.assign(config, { puzzleChallengeEnabled: true, puzzleStudyDaysPerTurn: 2, adEverySessions: 3 });
    await release('2026', '2026-01-01');
  });

  describe('opening a turn', () => {
    it('is hidden before the first session, locked under six words, then ready at once', async () => {
      await onboard(30);
      expect(await overview()).toMatchObject({ state: 'hidden', studyDaysNeeded: null, turnId: null, replayRequiresAd: null, waitingPieces: 0 });
      await learn(4);
      expect(await overview()).toMatchObject({ state: 'locked', wordsNeeded: 2 });
      expect((await openTurn().expect(409)).body).toMatchObject({ code: 'PUZZLE_LOCKED', details: { wordsNeeded: 2 } });
      await learn(2);
      const ready = await overview();
      expect(ready).toMatchObject({
        state: 'ready', wordsNeeded: 0, studyDaysNeeded: null, turnId: null,
        set: { id: '2026', isComplete: false, completedPictures: 0, current: { picture: 1, tray: ORDER.slice(0, 3) } },
      });
      expect(ready.set.pictures).toHaveLength(PICTURES_PER_SET);
      expect(await h.count(puzzleTurns)).toBe(0);
    });

    it('counts words that share a gloss once', async () => {
      await onboard(8);
      await learn(6);
      const [a, b] = await h.db.select().from(userMeaningProgress).limit(2);
      for (const p of [a, b]) {
        await h.db.execute(sql`INSERT INTO user_meaning_overrides (user_id, meaning_id, locale, content) VALUES (${p.userId}, ${p.meaningId}, 'vi-VN', '{"meaningText":"Khách hàng"}')`);
      }
      expect(await overview()).toMatchObject({ state: 'locked', wordsNeeded: 1 });
    });

    it('freezes a full set without server ids, and returns the same one until it is committed', async () => {
      await onboard(30);
      await learn(20);
      const set = (await openTurn().expect(201)).body;
      expect(set).toMatchObject({
        kind: 'first', policyVersion: POLICY.puzzle.version, explanationLocale: 'vi-VN', rules: { hearts: 3, visiblePairs: 4, heardFirst: POLICY.puzzle.heardFirst },
        reward: { pieces: 1, wagerPieces: 2 }, notice: { repeatsWords: false, isShort: false },
      });
      expect([set.match.length, set.stress.length, set.spelling.length]).toEqual([6, 4, 3]);
      expect(set.wager).toMatchObject({ syllables: expect.any(Array), errors: expect.any(Array) });
      expect(set.match[0]).toEqual({ id: expect.any(String), word: expect.any(String), meaning: expect.stringContaining('nghĩa'), audioUrl: expect.stringContaining('https://') });
      expect(JSON.stringify(set)).not.toMatch(/wordId|meaningId|misspellingId/);

      expect(await overview()).toMatchObject({ state: 'ready', turnId: set.turnId });
      await learn(1);
      h.clock.advance(200 * DAY);
      expect((await openTurn().expect(200)).body).toEqual(set);
      await expect(h.db.update(puzzleAttempts).set({ plan: {} as never })).rejects.toThrow();
    });

    it('has only the match stage for words without forms', async () => {
      await onboard(10, { forms: false });
      await learn(8);
      expect((await openTurn().expect(201)).body).toMatchObject({ order: ['match'], stress: [], spelling: [], wager: null, notice: { isShort: true } });
    });

    it('creates one turn when two devices open it at once', async () => {
      await onboard(20);
      await learn(10);
      const both = await Promise.all([openTurn(), openTurn()]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
      expect(both[0].body).toEqual(both[1].body);
      expect(await h.count(puzzleTurns)).toBe(1);
    });

    it('keeps the query count flat as words grow', async () => {
      await onboard(40);
      await learn(8);
      const few = [await h.countQueries(() => overview()), await h.countQueries(() => openTurn().expect(201))];
      await h.db.delete(puzzleTurns);
      await learn(30);
      const many = [await h.countQueries(() => overview()), await h.countQueries(() => openTurn().expect(201))];
      expect(many.map((r) => r.queries)).toEqual(few.map((r) => r.queries));
      expect(few[0].queries).toBe(1);
    });
  });

  describe('committing', () => {
    beforeEach(async () => {
      await onboard(40);
      await learn(20);
    });

    it.each([
      ['cleared', {}, 1], ['wager_won', { wager: 'win' as const }, 2], ['wager_lost', { wager: 'lose' as const }, 0], ['out_of_hearts', LOSE, 0],
    ])('%s', async (outcome, opts, pieces) => {
      const { result, status } = await playTurn(opts);
      expect(status).toBe('committed');
      expect(result).toMatchObject({ outcome, pieces, waitingPieces: pieces, canReplay: outcome === 'out_of_hearts' });
      const state = pieces > 0 ? 'piece' : outcome === 'out_of_hearts' ? 'replay' : 'waiting';
      expect(await overview()).toMatchObject({ state, waitingPieces: pieces, studyDaysNeeded: 2 });
    });

    it('replays the same body, refuses another, and hides other learners\' attempts', async () => {
      const set = (await openTurn().expect(201)).body;
      const body = play(set, LOSE);
      const [a, b] = await Promise.all([commit(set.attemptId, body), commit(set.attemptId, body)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body).toEqual(b.body);
      config.puzzleChallengeEnabled = false;
      expect((await commit(set.attemptId, body).expect(200)).body).toEqual(a.body);
      expect((await commit(set.attemptId, play(set)).expect(409)).body.code).toBe('PUZZLE_COMMIT_CONFLICT');
      const other = await h.token('user-2');
      expect((await api('post', `/v1/puzzle/attempts/${set.attemptId}/commit`, other).send(body).expect(404)).body.code).toBe('PUZZLE_NOT_FOUND');
    });

    it('refuses events that break the rules and leaves the attempt open', async () => {
      const set = (await openTurn().expect(201)).body;
      const body = play(set);
      for (const events of [body.events.slice(0, -1), [...body.events, body.events[0]], [{ seq: 1, type: 'nope' }], []]) {
        expect((await commit(set.attemptId, { ...body, events }).expect(422)).body.code).toBe('PUZZLE_INVALID_EVENTS');
      }
      expect((await openTurn().expect(200)).body).toEqual(set);
    });

    it('remembers answered and missed words, and forgets a miss after a clean first attempt', async () => {
      const { set } = await playTurn(LOSE);
      const rows = await h.db.select().from(puzzleWords);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.isMissed && r.lastAskedTurn === 1)).toBe(true);

      // A clean replay shows the answers first, so the misses stay.
      const again = (await replay(set.turnId).expect(201)).body;
      await commit(again.attemptId, play(again)).expect(200);
      expect(await h.count(puzzleWords, eq(puzzleWords.isMissed, true))).toBe(rows.length);

      // The next turn may avoid words just seen; by the one after, the missed ones come first.
      for (let turn = 2; turn <= 3; turn += 1) {
        await placeAll();
        await studyTwoDays();
        await playTurn();
      }
      expect(await h.count(puzzleWords, eq(puzzleWords.isMissed, true))).toBe(0);
    });

    it('survives misspellings removed while the turn was open', async () => {
      const set = (await openTurn().expect(201)).body;
      await h.db.delete(wordMisspellings);
      await commit(set.attemptId, play(set)).expect(200);
      expect(await h.count(puzzleWords, eq(puzzleWords.kind, PUZZLE_KIND.SPELLING))).toBe(3);
    });

    it('changes nothing in learning: schedule, speaking, LP or active days', async () => {
      const snapshot = async () => ({
        progress: await h.db.select().from(userMeaningProgress).orderBy(userMeaningProgress.meaningId),
        speaking: await h.count(userSpeakingProgress), lp: await h.count(learningPointAwards), sessions: await h.count(learningSessions),
        history: (await api('get', '/v1/me/learning-journey?period=all').expect(200)).body,
      });
      const before = await snapshot();
      await playTurn({ miss: 2, wager: 'win' });
      expect(await snapshot()).toEqual(before);
    });
  });

  describe('study days', () => {
    beforeEach(async () => {
      await onboard(40);
      await learn(20);
    });

    it('opens the next turn after two more study days, not counting the day already spent', async () => {
      await playTurn({ wager: 'lose' });
      expect(await overview()).toMatchObject({ state: 'waiting', studyDaysNeeded: 2, studyTodayCounts: false });
      await learn(1);
      expect(await overview()).toMatchObject({ studyDaysNeeded: 2 });
      h.clock.advance(DAY);
      expect(await overview()).toMatchObject({ studyDaysNeeded: 2, studyTodayCounts: true });
      await learn(1);
      await learn(1);
      expect(await overview()).toMatchObject({ studyDaysNeeded: 1, studyTodayCounts: false });
      expect((await openTurn().expect(409)).body).toMatchObject({ code: 'PUZZLE_TURN_NOT_READY', details: { studyDaysNeeded: 1 } });
      h.clock.advance(5 * DAY);
      await learn(1);
      expect(await overview()).toMatchObject({ state: 'ready', studyDaysNeeded: 0 });
      await openTurn().expect(201);
      const [, second] = await h.db.select().from(puzzleTurns).orderBy(puzzleTurns.number);
      expect(second).toMatchObject({ number: 2, openedOn: '2026-11-08' });
    });

    it('does not save up days studied while a turn is held', async () => {
      const set = (await openTurn().expect(201)).body;
      await studyTwoDays();
      h.clock.advance(DAY);
      await commit(set.attemptId, play(set, { wager: 'lose' })).expect(200);
      expect(await overview()).toMatchObject({ studyDaysNeeded: 2, studyTodayCounts: true });
    });

    it.each(['study first', 'play first'])('counts the day the game ended on: %s', async (order) => {
      const set = (await openTurn().expect(201)).body;
      h.clock.advance(DAY);
      if (order === 'study first') await learn(1);
      await commit(set.attemptId, play(set, { wager: 'lose' })).expect(200);
      if (order === 'play first') await learn(1);
      expect(await overview()).toMatchObject({ studyDaysNeeded: 1 });
    });

    it('counts from `endedAt` when the commit arrives late, within the attempt\'s life', async () => {
      const set = (await openTurn().expect(201)).body;
      const body = play(set, LOSE);
      await studyTwoDays();
      // The next turn is already open, so there is nothing to replay.
      expect((await commit(set.attemptId, { ...body, endedAt: '2001-01-01T00:00:00Z' }).expect(200)).body.result).toMatchObject({ canReplay: false });
      expect((await h.first(puzzleTurns)).firstEndedOn).toBe('2026-11-02');
      expect(await overview()).toMatchObject({ state: 'ready', studyDaysNeeded: 0 });
      expect((await replay(set.turnId).expect(409)).body.code).toBe('PUZZLE_REPLAY_UNAVAILABLE');
    });

    it('uses the learner\'s own calendar', async () => {
      // 23:30 on 2 Nov in Ho Chi Minh City, then 00:30 the next day: one UTC day, two local ones.
      const set = (await openTurn().expect(201)).body;
      h.clock.advance(13.5);
      await commit(set.attemptId, play(set, { wager: 'lose' })).expect(200);
      h.clock.advance(1);
      await learn(1);
      expect(await overview()).toMatchObject({ studyDaysNeeded: 1 });
    });

    it('keeps the number of days a learner started counting with', async () => {
      await playTurn({ wager: 'lose' });
      config.puzzleStudyDaysPerTurn = 5;
      expect(await overview()).toMatchObject({ studyDaysNeeded: 2 });
      await studyTwoDays();
      await playTurn({ wager: 'lose' });
      expect(await overview()).toMatchObject({ studyDaysNeeded: 5 });
    });

    it('agrees with the journey\'s active days', async () => {
      config.puzzleStudyDaysPerTurn = 30;
      await playTurn({ wager: 'lose' });
      const activeDays = async () => (await api('get', '/v1/me/learning-journey?period=all').expect(200)).body.period.activeDays;
      const before = await activeDays();
      for (const hours of [20, 3, 2, 40, 24, 24]) {
        h.clock.advance(hours);
        await learn(1);
      }
      expect(30 - (await overview()).studyDaysNeeded).toBe(await activeDays() - before);
    });
  });

  describe('replay', () => {
    beforeEach(async () => {
      await onboard(40);
      await learn(20);
    });

    it('needs an ad on the free plan, then gives the same questions in another order', async () => {
      const { set } = await playTurn(LOSE);
      expect(await overview()).toMatchObject({ state: 'replay', turnId: set.turnId, replayRequiresAd: true });
      expect((await replay(set.turnId, {}).expect(422)).body.code).toBe('PUZZLE_AD_REQUIRED');
      await replay(set.turnId, { grant: 'not_required' }).expect(400);
      const both = await Promise.all([replay(set.turnId, { grant: 'ad_unavailable' }), replay(set.turnId)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
      const again = both[0].body;
      expect(both[1].body).toEqual(again);
      expect(again).toMatchObject({ turnId: set.turnId, kind: 'replay', wager: null, order: set.order });
      const words = (s: Json) => s.match.map((q: Json) => q.word);
      expect(words(again)).not.toEqual(words(set));
      expect(words(again).sort()).toEqual(words(set).sort());

      // Once started it outlives the next turn, which waits for it.
      await studyTwoDays();
      expect((await openTurn().expect(200)).body).toEqual(again);
      expect((await commit(again.attemptId, play(again)).expect(200)).body.result).toMatchObject({ outcome: 'cleared', pieces: 1, canReplay: false });
      await replay(set.turnId).expect(409);
      await placeAll();
      await openTurn().expect(201);
    });

    it('starts at the stage the hearts ran out in, from every entry point', async () => {
      const { set, result } = await playTurn({ ...LOSE, missFrom: 1 });
      const lost = set.order[1];
      expect(result).toMatchObject({ outcome: 'out_of_hearts', canReplay: true, lostStage: lost });
      expect(await overview()).toMatchObject({ state: 'replay', replaySegment: lost });
      expect(set.startSegment).toBeUndefined();

      const again = (await replay(set.turnId).expect(201)).body;
      expect(again).toMatchObject({ kind: 'replay', startSegment: lost, wager: null });
      expect((await openTurn().expect(200)).body).toEqual(again);
      expect((await commit(again.attemptId, play(again)).expect(200)).body.result).toMatchObject({ outcome: 'cleared', pieces: 1 });
      expect((await overview()).replaySegment).toBeNull();
    });

    it('needs no ad for Premium or with ads off, whatever the app sends', async () => {
      const { set } = await playTurn(LOSE);
      config.adEverySessions = 0;
      expect(await overview()).toMatchObject({ replayRequiresAd: false });
      config.adEverySessions = 3;
      const { userId } = await h.first(puzzleTurns);
      await h.db.insert(userEntitlements).values({
        userId, source: 'redeem', externalId: 'x', status: 'active', expiresAt: new Date('2100-01-01'),
      } as never);
      expect(await overview()).toMatchObject({ replayRequiresAd: false });
      await replay(set.turnId).expect(201);
      expect((await h.first(puzzleAttempts, eq(puzzleAttempts.kind, 'replay'))).replayGrant).toBe('not_required');
    });

    it('is only for a first attempt that ran out of hearts', async () => {
      const { set } = await playTurn({ wager: 'lose' });
      expect((await replay(set.turnId).expect(409)).body.code).toBe('PUZZLE_REPLAY_UNAVAILABLE');
      expect((await replay(crypto.randomUUID()).expect(404)).body.code).toBe('PUZZLE_NOT_FOUND');
    });

    it('is still possible after retention removed other plans', async () => {
      const { set } = await playTurn(LOSE);
      h.clock.advance(100 * DAY);
      await h.app.get(MaintenanceService).cleanup();
      const again = (await replay(set.turnId).expect(201)).body;
      await commit(again.attemptId, play(again, LOSE)).expect(200);
      h.clock.advance(100 * DAY);
      await h.app.get(MaintenanceService).cleanup();
      const rows = await h.db.select().from(puzzleAttempts);
      expect(rows.map((r) => [r.plan, r.events, r.outcome])).toEqual([[null, null, 'out_of_hearts'], [null, null, 'out_of_hearts']]);
    });
  });

  describe('pictures', () => {
    beforeEach(async () => {
      await onboard(40);
      await learn(20);
    });

    it('places pieces from the tray only, and holds the next turn until they are placed', async () => {
      await playTurn({ wager: 'win' });
      await studyTwoDays();
      expect((await openTurn().expect(409)).body.code).toBe('PUZZLE_PIECES_WAITING');
      const refused = [{ setId: '2026', picture: 1, piece: 0 }, { setId: '2026', picture: 2, piece: 3 }, { setId: '1999', picture: 1, piece: 3 }, { setId: '2026', picture: 99, piece: 3 }];
      for (const body of refused) expect((await place(body).expect(409)).body.code).toBe('PUZZLE_PLACEMENT_INVALID');

      const piece = { setId: '2026', picture: 1, piece: 2 };
      const [a, b] = await Promise.all([place(piece).expect(200), place(piece).expect(200)]);
      expect(a.body).toEqual({ waitingPieces: 1, pictureCompleted: false, setCompleted: false, current: { picture: 1, tray: [3, 4, 0] } });
      expect(b.body).toEqual(a.body);
      await place({ ...piece, piece: 3 }).expect(200);
      expect((await place({ ...piece, piece: 4 }).expect(409)).body.code).toBe('PUZZLE_PLACEMENT_INVALID');
      expect((await overview()).state).toBe('ready');
    });

    it('carries the second piece over to the next picture and shows the finished one', async () => {
      await playTurn({ wager: 'win' });
      await fill('2026', 4);
      expect((await place({ setId: '2026', picture: 1, piece: 1 }).expect(200)).body).toMatchObject({ waitingPieces: 1, pictureCompleted: true, current: { picture: 2 } });
      expect((await place({ setId: '2026', picture: 2, piece: 3 }).expect(200)).body).toMatchObject({ waitingPieces: 0, pictureCompleted: false });
      const { sets } = (await api('get', '/v1/me/puzzle/collection').expect(200)).body;
      expect(sets).toHaveLength(1);
      expect(sets[0]).toMatchObject({ id: '2026', isComplete: false, completedPictures: 1 });
      expect(sets[0].pictures.slice(0, 3)).toMatchObject([
        { placed: [0, 1, 2, 3, 4], imageUrl: 'https://cdn.test/puzzle/2026/1.jpg', names },
        { placed: [3], imageUrl: 'https://cdn.test/puzzle/2026/2.jpg', names: null },
        { placed: [], imageUrl: null, names: null },
      ]);
    });

    it('offers no wager for the last piece, then only practice turns, then the new set', async () => {
      await playTurn({ wager: 'lose' });
      await h.db.delete(puzzleTurns).where(sql`number > 1`);
      await fill('2026', PIECES_PER_SET - 1);
      // The filler turns are the latest now; let them count from today like the real one.
      await studyTwoDays();
      const last = (await openTurn().expect(201)).body;
      expect(last).toMatchObject({ reward: { pieces: 1 }, wager: null, notice: { isShort: false } });
      await commit(last.attemptId, play(last)).expect(200);
      const o = await overview();
      expect((await place({ setId: '2026', picture: o.set.current.picture, piece: o.set.current.tray[0] }).expect(200)).body)
        .toEqual({ waitingPieces: 0, pictureCompleted: true, setCompleted: true, current: null });

      await studyTwoDays();
      expect(await overview()).toMatchObject({ state: 'ready', set: { id: '2026', isComplete: true, completedPictures: 12, current: null } });
      const practice = (await openTurn().expect(201)).body;
      expect(practice).toMatchObject({ reward: { pieces: 0, wagerPieces: 0 }, wager: null });
      expect((await commit(practice.attemptId, play(practice, LOSE)).expect(200)).body.result).toMatchObject({ outcome: 'out_of_hearts', canReplay: false });
      await replay(practice.turnId).expect(409);

      await release('2027', '2026-11-03');
      expect((await overview()).set).toMatchObject({ id: '2027', isComplete: false });
      expect((await api('get', '/v1/me/puzzle/collection').expect(200)).body.sets.map((s: Json) => s.id)).toEqual(['2027', '2026']);
    });

    it('keeps filling a started set when a newer one is released; a newcomer starts with the newest', async () => {
      await release('2027', '2026-11-03');
      expect((await overview()).set.id).toBe('2026');
      await playTurn();
      h.clock.advance(2 * DAY);
      // Won for 2026, not placed yet.
      expect((await overview()).set.id).toBe('2026');
      await placeAll();
      expect((await overview()).set.id).toBe('2026');
      expect((await overview(await h.token('user-2'))).set.id).toBe('2027');
    });
  });

  describe('turned off', () => {
    it('hides the game from newcomers but lets a player finish, place and look', async () => {
      await onboard(40);
      await learn(20);
      config.puzzleChallengeEnabled = false;
      expect((await overview()).state).toBe('hidden');
      expect((await openTurn().expect(403)).body.code).toBe('PUZZLE_DISABLED');

      config.puzzleChallengeEnabled = true;
      const set = (await openTurn().expect(201)).body;
      config.puzzleChallengeEnabled = false;
      expect((await openTurn().expect(200)).body).toEqual(set);
      await commit(set.attemptId, play(set)).expect(200);
      expect((await overview()).state).toBe('piece');
      await placeAll();
      await studyTwoDays();
      expect(await overview()).toMatchObject({ state: 'waiting', studyDaysNeeded: null });
      await openTurn().expect(403);
      expect((await api('get', '/v1/me/puzzle/collection').expect(200)).body.sets[0].pictures[0].placed).toHaveLength(1);
    });

    it('stays off while no picture set is released', async () => {
      await h.db.update(puzzleSets).set({ releasedOn: '2099-01-01' });
      await onboard(10);
      await learn(8);
      expect(await overview()).toMatchObject({ state: 'hidden', set: null });
      await openTurn().expect(403);
    });
  });

  describe('admin picture sets', () => {
    let admin: string;
    const adminApi = (method: 'get' | 'post' | 'put' | 'delete', path: string, token = admin) => api(method, `/admin/puzzle-sets${path}`, token);
    const putPicture = (n: number, body: object = {}) => adminApi('put', `/y2030/pictures/${n}`).send({ pieces: 5, order: ORDER, names, ...body });
    /** A square PNG header of `side` px; enough for the size check. */
    const png = (side: number, height = side) => {
      // Real pictures weigh megabytes, past the JSON body limit.
      const data = Buffer.alloc(3 * 1024 * 1024);
      data.writeUInt32BE(0x89504e47, 0);
      data.write('IHDR', 12, 'ascii');
      data.writeUInt32BE(side, 16);
      data.writeUInt32BE(height, 20);
      return data;
    };
    const upload = (n: number, data: Buffer, type = 'image/png') => adminApi('post', `/y2030/pictures/${n}/image`).attach('image', data, { filename: 'p', contentType: type });

    beforeEach(async () => { admin = await h.token('admin-1', 'admin'); });

    it('drafts a set of any size, uploads square images, and releases it once complete', async () => {
      await adminApi('post', '').send({ id: 'y2030' }).expect(201);
      expect((await adminApi('post', '').send({ id: 'y2030' }).expect(409)).body.code).toBe('DUPLICATE_CONTENT');
      await adminApi('post', '').send({ id: 'Bad Id' }).expect(400);
      for (let n = 1; n <= 13; n += 1) await putPicture(n, n === 2 ? { names: { vi: 'Hai' } } : {}).expect(200);
      await putPicture(3, { order: [0, 1] }).expect(200);
      await putPicture(4, { pieces: 6 }).expect(400);

      expect((await upload(1, png(2048), 'image/gif').expect(400)).body.code).toBe('VALIDATION_FAILED');
      await upload(1, png(1024)).expect(400);
      await upload(1, png(2048, 2000)).expect(400);
      await upload(99, png(2048)).expect(404);
      const uploaded = (await upload(1, png(2048)).expect(200)).body;
      expect(uploaded.pictures[0].imageUrl).toMatch(/^https:\/\/cdn\.example\.invalid\/puzzle\/y2030\/1-[0-9a-f]{16}\.png$/);
      expect(uploaded.problems).toEqual(expect.arrayContaining(['picture 2: no image', 'picture 3: order must list pieces 0–4 once each']));
      expect((await adminApi('put', '/y2030/release').send({ releasedOn: '2026-11-01' }).expect(422)).body.details.problems.length).toBeGreaterThan(0);

      await putPicture(2).expect(200);
      await putPicture(3).expect(200);
      for (let n = 2; n <= 13; n += 1) await upload(n, png(2048)).expect(200);
      const released = (await adminApi('put', '/y2030/release').send({ releasedOn: '2026-11-01' }).expect(200)).body;
      expect(released).toMatchObject({ releasedOn: '2026-11-01', inUse: false, learners: 0, pieceCount: 65, problems: [] });
      expect(released.pictures).toHaveLength(13);

      // Released: names and images may change, nothing else.
      expect((await putPicture(1, { order: [0, 1, 2, 3, 4] }).expect(409)).body.code).toBe('CONTENT_LOCKED');
      await putPicture(1, { names: { vi: 'Một' } }).expect(422);
      await putPicture(1, { names: { ...names, vi: 'Một' } }).expect(200);
      await upload(1, png(4096)).expect(200);
      await adminApi('delete', '/y2030/pictures/1').expect(409);
      await adminApi('delete', '/y2030').expect(409);
      await adminApi('get', '/y2030', await h.token('learner')).expect(403);
      expect((await adminApi('get', '').expect(200)).body.sets.map((s: Json) => s.id)).toEqual(['y2030', '2026']);
    });

    it('takes a release back only while no learner plays the set', async () => {
      await onboard(20);
      await learn(10);
      await adminApi('post', '').send({ id: 'y2030' }).expect(201);
      await adminApi('put', '/y2030/release').send({ releasedOn: null }).expect(200);
      await adminApi('delete', '/y2030').expect(204);
      await openTurn().expect(201);
      expect((await adminApi('put', '/2026/release').send({ releasedOn: null }).expect(409)).body.code).toBe('CONTENT_LOCKED');
      expect((await adminApi('get', '/2026').expect(200)).body).toMatchObject({ inUse: true, learners: 1, releasedOn: '2026-01-01' });
    });
  });

  it('goes away with the account', async () => {
    await onboard(20);
    await learn(10);
    await playTurn({ miss: 1 });
    await placeAll();
    h.authUsers.push({ id: 'user-1' });
    await api('delete', '/v1/me').expect(200);
    for (const table of [puzzleTurns, puzzleAttempts, puzzlePlacements, puzzleWords]) expect(await h.count(table, and())).toBe(0);
  });
});
