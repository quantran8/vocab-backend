import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  DEFAULT_ACCENT, PUZZLE_ATTEMPT_KIND, PUZZLE_ATTEMPT_STATUS, PUZZLE_KIND, PUZZLE_OUTCOME,
} from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { DB, Db, Executor, Tx } from '../../../db/db';
import { lockLearner } from '../../../db/lock-learner';
import { puzzleAttempts, puzzlePlacements, puzzleTurns } from '../../../db/schema';
import { learnedContent } from '../../challenge/repositories/learned-content.sql';
import { studyDay, studySessionsFrom } from '../../learning-history/repositories/study-sessions.sql';
import { PoolMeaning, PoolWord } from '../domain/compose-set';
import { AskedWord } from '../domain/puzzle-plan';
import { PictureSet, Placement } from '../domain/puzzle-sets';
import { TurnSummary } from '../domain/puzzle-state';

const { puzzle } = POLICY;

export interface BoardRow { turn: TurnSummary | null; pieces: number; placements: Placement[]; sets: PictureSet[] }
export interface StateRow extends BoardRow {
  locale: string; today: string; lastStudyDay: string | null; countedDays: string[]; meanings: { lemma: string; gloss: string }[];
}
/** `audioUrl` is still the stored asset key. */
export interface PoolRow { words: (Omit<PoolWord, 'meanings'> & { meanings: PoolMeaning[] })[]; lastWagerLemma: string | null }

/** Latest turn with its attempts, pieces ever won, every placed piece, and the released picture sets, newest first. */
const boardColumns = (userId: string, now: Date) => sql`
  (SELECT json_build_object(
      'id', t.id, 'number', t.number, 'setId', t.set_id, 'openedOn', t.opened_on, 'firstEndedOn', t.first_ended_on, 'nextTurnDays', t.next_turn_days,
      'attempts', (SELECT COALESCE(json_agg(json_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'outcome', a.outcome, 'lostStage', a.commit_response->'result'->>'lostStage')), '[]'::json)
        FROM puzzle_attempts a WHERE a.turn_id = t.id))
    FROM puzzle_turns t WHERE t.user_id = ${userId}::uuid ORDER BY t.number DESC LIMIT 1) AS turn,
  (SELECT COALESCE(sum(a.pieces), 0)::int FROM puzzle_attempts a WHERE a.user_id = ${userId}::uuid) AS pieces,
  (SELECT COALESCE(json_agg(json_build_object('setId', p.set_id, 'picture', p.picture, 'piece', p.piece, 'placedAt', p.placed_at)), '[]'::json)
    FROM puzzle_placements p WHERE p.user_id = ${userId}::uuid) AS placements,
  (SELECT COALESCE(json_agg(json_build_object('id', s.id, 'releasedOn', s.released_on, 'pictures', (
      SELECT json_agg(json_build_object('pieces', p.pieces, 'image', p.image_url, 'order', p.piece_order, 'names', p.names) ORDER BY p.picture)
      FROM puzzle_pictures p WHERE p.set_id = s.id)) ORDER BY s.released_on DESC, s.id), '[]'::json)
    FROM puzzle_sets s WHERE s.released_on <= (${now}::timestamptz AT TIME ZONE 'UTC')::date) AS sets`;

@Injectable()
export class PuzzleRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Runs with the learner's row locked, so two devices never create the same turn, replay or placement twice. */
  locked<T>(userId: string, run: (tx: Tx) => Promise<T>) {
    return this.db.transaction(async (tx) => {
      await lockLearner(tx, userId);
      return run(tx);
    });
  }

  async board(userId: string, now: Date, executor: Executor = this.db) {
    const { rows: [row] } = await executor.execute<BoardRow & Record<string, unknown>>(sql`SELECT ${boardColumns(userId, now)}`);
    return row;
  }

  /** Everything the state depends on, in one statement whose reads do not grow with the learner's words or sessions. */
  async state(userId: string, now: Date, executor: Executor = this.db) {
    const { rows: [row] } = await executor.execute<StateRow & Record<string, unknown>>(sql`
      WITH cfg AS (
        SELECT time_zone AS tz, explanation_locale AS locale, (${now}::timestamptz AT TIME ZONE time_zone)::date AS today
        FROM user_settings WHERE user_id = ${userId}::uuid
      ), turn AS (
        SELECT opened_on, first_ended_on, next_turn_days FROM puzzle_turns WHERE user_id = ${userId}::uuid ORDER BY number DESC LIMIT 1
      )
      SELECT (SELECT locale FROM cfg) AS locale, (SELECT today::text FROM cfg) AS today, ${boardColumns(userId, now)},
        (SELECT ${studyDay}::text ${studySessionsFrom(userId, now)} ORDER BY s.committed_at DESC LIMIT 1) AS "lastStudyDay",
        -- Two days of slack keep the index range right in every time zone.
        COALESCE((SELECT json_agg(d.day ORDER BY d.day) FROM (
          SELECT DISTINCT ${studyDay} AS day ${studySessionsFrom(userId, now)}
            AND s.committed_at >= (SELECT (first_ended_on - 2)::timestamptz FROM turn)
            AND ${studyDay} >= (SELECT first_ended_on FROM turn) AND ${studyDay} > (SELECT opened_on FROM turn)
          ORDER BY day LIMIT (SELECT next_turn_days FROM turn)) d), '[]'::json) AS "countedDays",
        COALESCE((SELECT json_agg(m) FROM (
          SELECT l.lemma, l.gloss FROM (${learnedContent(userId, sql`(SELECT locale FROM cfg)`)}) l
          ORDER BY l.learned_at, l."meaningId" LIMIT ${puzzle.unlockScanLimit}) m), '[]'::json) AS meanings`);
    return row;
  }

  /** Learned words a set may use. Over the limit, keep missed words, then never asked (newest first), then longest unseen. */
  async pool(tx: Tx, userId: string, locale: string): Promise<PoolRow> {
    const { rows: [row] } = await tx.execute<PoolRow & Record<string, unknown>>(sql`
      WITH history AS (
        SELECT word_id, bool_or(is_missed) AS missed, max(last_asked_turn) AS last_turn,
          json_object_agg(kind, json_build_object('turn', last_asked_turn, 'missed', is_missed, 'misspellingId', last_misspelling_id)) AS kinds
        FROM puzzle_words WHERE user_id = ${userId}::uuid GROUP BY word_id
      ), learned AS (
        SELECT wt.word_id, min(l.learned_at) AS learned_at, json_agg(json_build_object(
            'meaningId', l."meaningId", 'gloss', btrim(l.gloss), 'partOfSpeech', wt.part_of_speech, 'cefr', l.snapshot->>'cefrLevel', 'ipa', sound.value->>'ipa', 'audioUrl', sound.value->>'audioUrl',
            'stressedIndex', stress.stressed_index,
            'example', (SELECT json_build_object('text', e->>'text', 'start', (e->'targetLocator'->>'start')::int, 'end', (e->'targetLocator'->>'end')::int)
              FROM jsonb_array_elements(l.snapshot->'examples') e WHERE e->'targetLocator' ? 'start' LIMIT 1))
          ORDER BY l."meaningId") AS meanings
        FROM (${learnedContent(userId, sql`${locale}`)}) l
        JOIN word_types wt ON wt.id = l.type_id
        CROSS JOIN LATERAL (
          SELECT value FROM jsonb_array_elements(l.snapshot->'pronunciations')
          ORDER BY value->>'accentLocale' = ${DEFAULT_ACCENT} DESC LIMIT 1) sound
        -- Stress only for the IPA the learner is shown.
        LEFT JOIN pronunciations stress ON stress.meaning_id = l."meaningId"
          AND stress.accent_locale = sound.value->>'accentLocale' AND stress.ipa = sound.value->>'ipa'
        GROUP BY wt.word_id
      ), picked AS (
        SELECT l.*, h.kinds FROM learned l LEFT JOIN history h USING (word_id)
        ORDER BY COALESCE(h.missed, false) DESC, h.last_turn NULLS FIRST, l.learned_at DESC, l.word_id
        LIMIT ${puzzle.poolScanLimit}
      )
      SELECT
        (SELECT w.lemma FROM puzzle_words pw JOIN words w ON w.id = pw.word_id
          WHERE pw.user_id = ${userId}::uuid AND pw.kind = ${PUZZLE_KIND.WAGER} ORDER BY pw.last_asked_turn DESC LIMIT 1) AS "lastWagerLemma",
        COALESCE((SELECT json_agg(json_build_object(
            'wordId', w.id, 'lemma', w.lemma, 'learnedAt', p.learned_at, 'syllables', w.syllables,
            -- Over every meaning the learner can see, learned or not: they may know the other one (record: ˈrec·ord, re·ˈcord).
            'stressVaries', (SELECT count(DISTINCT pr.stressed_index) > 1 FROM word_types swt
              JOIN meanings sm ON sm.type_id = swt.id AND (sm.owner_user_id IS NULL OR sm.owner_user_id = ${userId}::uuid)
              JOIN pronunciations pr ON pr.meaning_id = sm.id AND pr.accent_locale = ${DEFAULT_ACCENT}
              WHERE swt.word_id = w.id),
            'meanings', p.meanings, 'history', COALESCE(p.kinds, '{}'::json), 'misspellings', COALESCE(m.list, '[]'::json)) ORDER BY w.id)
          FROM picked p JOIN words w ON w.id = p.word_id
          LEFT JOIN (
            SELECT word_id, json_agg(json_build_object(
                'id', id, 'shown', shown, 'wrongIndex', wrong_index, 'correctFix', correct_fix, 'decoys', decoys) ORDER BY id) AS list
            FROM word_misspellings WHERE word_id IN (SELECT word_id FROM picked) GROUP BY word_id) m ON m.word_id = p.word_id), '[]'::json) AS words`);
    return row;
  }

  async insertTurn(tx: Tx, turn: typeof puzzleTurns.$inferInsert) {
    await tx.insert(puzzleTurns).values(turn);
  }

  async insertAttempt(tx: Tx, attempt: typeof puzzleAttempts.$inferInsert) {
    await tx.insert(puzzleAttempts).values(attempt);
  }

  async ownsTurn(tx: Tx, userId: string, turnId: string) {
    const [row] = await tx.select({ id: puzzleTurns.id }).from(puzzleTurns).where(and(eq(puzzleTurns.id, turnId), eq(puzzleTurns.userId, userId)));
    return row !== undefined;
  }

  async attempt(tx: Tx, userId: string, attemptId: string) {
    const [row] = await tx
      .select({
        id: puzzleAttempts.id, turnId: puzzleAttempts.turnId, kind: puzzleAttempts.kind, status: puzzleAttempts.status,
        policyVersion: puzzleAttempts.policyVersion, plan: puzzleAttempts.plan, issuedAt: puzzleAttempts.issuedAt,
        commitRequestSha256: puzzleAttempts.commitRequestSha256, commitResponse: puzzleAttempts.commitResponse, turnNumber: puzzleTurns.number,
      })
      .from(puzzleAttempts)
      .innerJoin(puzzleTurns, eq(puzzleTurns.id, puzzleAttempts.turnId))
      .where(and(eq(puzzleAttempts.id, attemptId), eq(puzzleAttempts.userId, userId)));
    return row;
  }

  /** Counting for the next turn starts on the learner's local day of `endedAt`. */
  async endFirstAttempt(tx: Tx, userId: string, turnId: string, endedAt: Date, nextTurnDays: number) {
    await tx.update(puzzleTurns).set({
      firstEndedOn: sql`(${endedAt}::timestamptz AT TIME ZONE (SELECT time_zone FROM user_settings WHERE user_id = ${userId}::uuid))::date`,
      nextTurnDays,
    }).where(eq(puzzleTurns.id, turnId));
  }

  async commitAttempt(tx: Tx, attemptId: string, patch: Partial<typeof puzzleAttempts.$inferInsert>) {
    await tx.update(puzzleAttempts).set({ ...patch, status: PUZZLE_ATTEMPT_STATUS.COMMITTED }).where(eq(puzzleAttempts.id, attemptId));
  }

  /** The joins drop words and misspellings a content reload removed while the turn was open. */
  async recordWords(tx: Tx, userId: string, turnNumber: number, asked: AskedWord[]) {
    if (asked.length === 0) return;
    await tx.execute(sql`
      INSERT INTO puzzle_words (user_id, word_id, kind, last_asked_turn, last_misspelling_id, is_missed)
      SELECT ${userId}::uuid, w.id, a.kind, ${turnNumber}::int, m.id, a.missed
      FROM jsonb_to_recordset(${JSON.stringify(asked)}::jsonb) AS a("wordId" uuid, kind text, missed boolean, "misspellingId" uuid)
      JOIN words w ON w.id = a."wordId" LEFT JOIN word_misspellings m ON m.id = a."misspellingId"
      ON CONFLICT (user_id, word_id, kind) DO UPDATE SET last_asked_turn = excluded.last_asked_turn,
        last_misspelling_id = excluded.last_misspelling_id, is_missed = puzzle_words.is_missed OR excluded.is_missed`);
  }

  async clearMissed(tx: Tx, userId: string, wordIds: string[]) {
    if (wordIds.length === 0) return;
    await tx.execute(sql`
      UPDATE puzzle_words SET is_missed = false
      WHERE user_id = ${userId}::uuid AND is_missed AND word_id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(wordIds)}::jsonb))`);
  }

  async place(tx: Tx, placement: typeof puzzlePlacements.$inferInsert) {
    await tx.insert(puzzlePlacements).values(placement);
  }

  /** Plans and events go after retention, except the plan a replay could still be made from. */
  async purge(cutoff: Date) {
    await this.db.execute(sql`
      UPDATE puzzle_attempts a SET plan = NULL, events = NULL
      FROM puzzle_turns t
      WHERE t.id = a.turn_id AND a.plan IS NOT NULL AND a.committed_at <= ${cutoff}::timestamptz
        AND NOT (a.kind = ${PUZZLE_ATTEMPT_KIND.FIRST} AND a.outcome = ${PUZZLE_OUTCOME.OUT_OF_HEARTS} AND t.set_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM puzzle_attempts r WHERE r.turn_id = a.turn_id AND r.kind = ${PUZZLE_ATTEMPT_KIND.REPLAY})
          AND NOT EXISTS (SELECT 1 FROM puzzle_turns n WHERE n.user_id = t.user_id AND n.number > t.number))`);
  }
}
