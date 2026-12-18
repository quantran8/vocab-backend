import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { CHECKPOINT_STATE, CONTENT_STATUS, NEW_WORD_OVERRIDE_MODE, PerceivedLoad, SCHEDULER_VERSION, SESSION_MODE, SESSION_STATUS, SessionMode, TEMPLATE } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { DB, Db, toDate, Tx } from '../../../db/db';
import { checkpointChallenges, learningSessions } from '../../../db/schema';
import { SrsState } from '../../memory-srs/fsrs';
import { backlogSql, scopeLevelSql, scopeMembershipSql } from '../../review-load/repositories/review-scope.sql';
import { SessionPlan } from '../../session-planner/domain/session-plan';
import { lpContextColumnsSql, parseLpContext, RawLpContext } from '../../learning-points/repositories/effort.repository';
import { needPracticeWordsSql, weakSince } from '../../review-load/repositories/weak-scope.sql';
import { newWordCostSql, storedPaceSql } from '../../review-load/repositories/pace.sql';
import type { StoredPace } from '../../review-load/domain/pace';
import type { LoadAskHistory } from '../../review-load/domain/load-ask';
import { SpeakingState } from '../../speaking/speaking-progress';
import { learnedFormsSql } from '../../speaking/spoken-form.sql';
import { TargetRow } from '../domain/commit-evaluator';
import { MeaningLabel } from '../domain/result-summary';
import { WordCount } from '../domain/word-milestone';

export interface ProgressRow extends SrsState { meaningId: string }
export interface SpeakingRow extends SpeakingState { pronunciationId: string }
type SpeakingDates = Pick<SpeakingState, 'lastAssessedAt' | 'fluentAt'>;
type SrsDates = Pick<SrsState, 'learnedAt' | 'lastReviewedAt' | 'nextReviewAt'>;

export interface ScopeEvents { completedTopicIds: string[]; scopeExhausted: boolean; collectionCompleted: boolean }
export const NO_SCOPE_EVENTS: ScopeEvents = { completedTopicIds: [], scopeExhausted: false, collectionCompleted: false };

const settingsLocale = (userId: string) => sql`(SELECT explanation_locale FROM user_settings WHERE user_id = ${userId}::uuid)`;

type RawLoadAskHistory = Omit<LoadAskHistory, 'askedAt' | 'committedAt'> & { askedAt: string | null; committedAt: string | null; issuedAt: string };

// The Daily's chosen length and the learner's earlier Dailies, newest first, for whether its results ask how heavy it felt.
const loadAskSql = (userId: string) => sql`json_build_object(
  'minutes', (SELECT us.session_minutes FROM user_settings us WHERE us.user_id = ${userId}::uuid),
  'history', COALESCE((SELECT json_agg(h ORDER BY h."issuedAt" DESC, h.id DESC) FROM (
    SELECT o.id, (o.scope_snapshot->>'sessionMinutes')::int AS minutes, o.status = ${SESSION_STATUS.COMMITTED} AS committed,
      COALESCE((o.scope_snapshot->>'chainsToNewWords')::boolean, false) AS chains,
      o.load_asked_at AS "askedAt", o.perceived_load IS NOT NULL AS answered, o.committed_at AS "committedAt", o.issued_at AS "issuedAt"
    FROM learning_sessions o
    -- Ids are UUID v7, so they order sessions issued in the same instant.
    WHERE o.user_id = ${userId}::uuid AND o.mode = ${SESSION_MODE.DAILY} AND (o.issued_at, o.id) < (s.issued_at, s.id)
    ORDER BY o.issued_at DESC, o.id DESC
    LIMIT ${POLICY.pace.loadAsk.historyLimit}) h), '[]'::json))`;

// Reads the pre-write snapshot: "before" is what was unlearned, and a transition is when everything left was learned now.
function scopeEventsSql(userId: string) {
  const locale = settingsLocale(userId);
  return sql`(
    WITH learned_now AS (
      SELECT (x->>'meaning_id')::uuid AS meaning_id FROM p, jsonb_array_elements(p.d->'progress') x
      WHERE x->>'learned_session_id' IS NOT NULL
    ), collection_m AS (
      SELECT tm.topic_id, tm.meaning_id
      FROM user_learning_scope s
      JOIN topics t ON t.collection_id = s.collection_id AND t.owner_user_id IS NULL AND t.status = ${CONTENT_STATUS.PUBLISHED}
      JOIN topic_meanings tm ON tm.topic_id = t.id
      JOIN meanings m ON m.id = tm.meaning_id AND m.owner_user_id IS NULL
      JOIN active_meaning_publications a ON a.meaning_id = tm.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
      WHERE s.user_id = ${userId}::uuid
    ), pending AS (
      SELECT x.topic_id, x.meaning_id, x.in_scope, x.meaning_id IN (SELECT meaning_id FROM learned_now) AS learned
      FROM (
        SELECT c.topic_id, c.meaning_id, false AS in_scope FROM collection_m c
        UNION SELECT sm.topic_id, sm.meaning_id, true FROM (${scopeMembershipSql(userId, locale)}) sm
      ) x
      WHERE NOT EXISTS (SELECT 1 FROM user_meaning_progress u WHERE u.user_id = ${userId}::uuid AND u.meaning_id = x.meaning_id)
    ), done AS (
      SELECT topic_id FROM pending WHERE in_scope GROUP BY topic_id HAVING bool_and(learned) AND bool_or(learned)
    )
    SELECT jsonb_build_object(
      'completedTopicIds', COALESCE((SELECT jsonb_agg(topic_id ORDER BY topic_id) FROM done), '[]'::jsonb),
      'scopeExhausted', COALESCE((SELECT bool_and(learned) AND bool_or(learned) FROM pending WHERE in_scope), false),
      'collectionCompleted', COALESCE((SELECT bool_and(learned) AND bool_or(learned) FROM pending WHERE NOT in_scope), false)))`;
}

// Same count as the free plan's `learnedCount`: no publication or locale filter, so it can only grow. Null when the plan teaches nothing.
function wordCountSql(userId: string) {
  return sql`(
    SELECT json_build_object('before', count(DISTINCT wt.word_id) FILTER (WHERE x.learned), 'after', count(DISTINCT wt.word_id))
    FROM (
      SELECT meaning_id, true AS learned FROM user_meaning_progress WHERE user_id = ${userId}::uuid
      UNION ALL SELECT (l->>'meaningId')::uuid, false FROM jsonb_array_elements(s.plan->'learnSteps') l
    ) x
    JOIN meanings m ON m.id = x.meaning_id
    JOIN word_types wt ON wt.id = m.type_id)`;
}

@Injectable()
export class CommitRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  transaction<T>(run: (tx: Tx) => Promise<T>) {
    return this.db.transaction(run);
  }

  async findStatus(sessionId: string) {
    const [session] = await this.db
      .select({
        userId: learningSessions.userId,
        status: learningSessions.status,
        committedAt: learningSessions.committedAt,
        expiresAt: learningSessions.expiresAt,
        commitResponse: learningSessions.commitResponse,
      })
      .from(learningSessions)
      .where(eq(learningSessions.id, sessionId));
    return session;
  }

  // The user lock serialises a user's commits, so it must be taken before loadSession snapshots progress.
  // The timeout bounds each later statement, including waits on row locks.
  async lockUser(tx: Tx, userId: string) {
    await tx.execute(sql`
      SELECT set_config('statement_timeout', ${String(POLICY.session.commitTimeoutMs)}, true),
             (SELECT id FROM app_user WHERE id = ${userId}::uuid FOR UPDATE)`);
  }

  // One statement reads the session and everything it needs, LP history included. Progress rows are locked here, so no separate lock query.
  async loadSession(tx: Tx, userId: string, sessionId: string, now: Date) {
    // Ids are compared as `= ANY(ARRAY(...))`: the planner guesses thousands of rows for jsonb_array_elements, and with IN it
    // hash-joins the whole catalog's snapshots instead of using the primary keys.
    const planMeanings = sql`
      SELECT (g->>'meaningId')::uuid
      FROM jsonb_array_elements(s.plan->'tasks') t, jsonb_array_elements(t->'targets') g
      WHERE g->>'meaningId' IS NOT NULL
      UNION SELECT (l->>'meaningId')::uuid FROM jsonb_array_elements(s.plan->'learnSteps') l`;
    const planPronunciations = sql`
      SELECT (g->>'pronunciationId')::uuid
      FROM jsonb_array_elements(s.plan->'tasks') t, jsonb_array_elements(t->'targets') g
      WHERE g->>'pronunciationId' IS NOT NULL`;
    const recordedPronunciations = sql`
      SELECT (g->>'pronunciationId')::uuid
      FROM jsonb_array_elements(s.plan->'tasks') t, jsonb_array_elements(t->'targets') g
      WHERE t->>'template' = ${TEMPLATE.RECORDING} AND g->>'pronunciationId' IS NOT NULL`;
    // A result is shared by every learned Meaning with the recorded spoken form, the recorded one included.
    const recordedSiblings = sql`
      SELECT DISTINCT r.id AS recorded, f2.pronunciation_id AS sibling
      FROM (${recordedPronunciations}) r(id)
      JOIN (${learnedFormsSql(userId)}) f1 ON f1.pronunciation_id = r.id
      JOIN (${learnedFormsSql(userId)}) f2 ON f2.form = f1.form`;
    // A listening/speaking target names only a pronunciation: label it with the Meaning that owns it, if the learner has it.
    const labelMeanings = sql`
      ${planMeanings}
      UNION SELECT ump.meaning_id FROM pronunciations pr
      JOIN user_meaning_progress ump ON ump.meaning_id = pr.meaning_id AND ump.user_id = ${userId}::uuid
      WHERE pr.id = ANY(ARRAY(${planPronunciations}))`;
    const { rows } = await tx.execute<RawLpContext & {
      userId: string; mode: SessionMode; status: string; issuedAt: string; expiresAt: string; scopeSnapshot: { challengeId?: string; chainsToNewWords?: boolean };
      commitRequestSha256: string | null; commitResponse: unknown; shareUsageData: boolean | null;
      plan: SessionPlan | null;
      receipts: { id: string; taskId: string; validity: string; passed: boolean | null; accuracyScore: number | null; assessedAt: string }[];
      progress: (Omit<ProgressRow, keyof SrsDates> & Record<keyof SrsDates, string | null>)[];
      labels: MeaningLabel[];
      speaking: (Omit<SpeakingRow, keyof SpeakingDates> & { lastAssessedAt: string; fluentAt: string | null })[];
      speakingSiblings: Record<string, string[]>;
      wordCount: WordCount | null;
      pace: StoredPace | null;
      loadAsk: { minutes: number | null; history: RawLoadAskHistory[] } | null;
    }>(sql`
      SELECT s.user_id AS "userId", s.mode, s.status, s.issued_at AS "issuedAt", s.expires_at AS "expiresAt", s.scope_snapshot AS "scopeSnapshot",
        s.commit_request_sha256 AS "commitRequestSha256", s.commit_response AS "commitResponse",
        (SELECT share_usage_data FROM user_settings WHERE user_id = ${userId}::uuid) AS "shareUsageData",
        s.plan,
        COALESCE((SELECT json_agg(json_build_object(
            'id', r.id, 'taskId', r.task_id, 'validity', r.validity, 'passed', r.passed,
            'accuracyScore', r.accuracy_score, 'assessedAt', r.assessed_at))
          FROM speech_assessment_receipts r
          WHERE r.session_id = s.id AND r.consumed_at IS NULL AND r.expires_at > ${now}::timestamptz), '[]'::json) AS receipts,
        COALESCE((SELECT json_agg(json_build_object(
            'meaningId', p.meaning_id, 'learnedAt', p.learned_at, 'lastReviewedAt', p.last_reviewed_at, 'nextReviewAt', p.next_review_at,
            'stability', p.stability, 'difficulty', p.difficulty, 'lapseCount', p.lapse_count))
          FROM (
            SELECT * FROM user_meaning_progress
            WHERE user_id = ${userId}::uuid AND meaning_id = ANY(ARRAY(${planMeanings}))
            FOR UPDATE) p), '[]'::json) AS progress,
        COALESCE((SELECT json_agg(json_build_object(
            'meaningId', m.id, 'wordId', wt.word_id, 'lemma', pub.snapshot->>'lemma',
            'gloss', COALESCE(o.content->>'meaningText', pub.snapshot->>'meaningText'),
            'pronunciationIds', COALESCE((SELECT json_agg(e->>'id') FROM jsonb_array_elements(pub.snapshot->'pronunciations') e), '[]'::json)))
          FROM meanings m
          JOIN word_types wt ON wt.id = m.type_id
          JOIN active_meaning_publications a ON a.meaning_id = m.id AND a.locale = ${settingsLocale(userId)}
          JOIN meaning_publications pub ON pub.id = a.publication_id
          LEFT JOIN user_meaning_overrides o ON o.user_id = ${userId}::uuid AND o.meaning_id = m.id AND o.locale = a.locale
          WHERE m.id = ANY(ARRAY(${labelMeanings}))), '[]'::json) AS labels,
        COALESCE((SELECT json_agg(json_build_object(
            'pronunciationId', sp.pronunciation_id, 'status', sp.status, 'deviceSessions', sp.device_sessions, 'deviceStreak', sp.device_streak,
            'scoredSessions', sp.scored_sessions, 'scoreAvg', sp.score_avg, 'lastScore', sp.last_score, 'bestScore', sp.best_score,
            'lastPassed', sp.last_passed, 'lastAssessedAt', sp.last_assessed_at, 'fluentAt', sp.fluent_at))
          FROM (
            SELECT * FROM user_speaking_progress
            WHERE user_id = ${userId}::uuid
              AND pronunciation_id = ANY(ARRAY(${recordedPronunciations} UNION SELECT sibling FROM (${recordedSiblings}) rs))
            FOR UPDATE) sp), '[]'::json) AS speaking,
        COALESCE((SELECT json_object_agg(rs.recorded, rs.siblings)
          FROM (SELECT recorded, json_agg(sibling) AS siblings FROM (${recordedSiblings}) x GROUP BY recorded) rs), '{}'::json) AS "speakingSiblings",
        CASE WHEN jsonb_array_length(s.plan->'learnSteps') > 0 THEN ${wordCountSql(userId)} END AS "wordCount",
        CASE WHEN s.mode = ${SESSION_MODE.DAILY} THEN ${storedPaceSql(userId)} END AS pace,
        CASE WHEN s.mode = ${SESSION_MODE.DAILY} THEN ${loadAskSql(userId)} END AS "loadAsk",
        ${lpContextColumnsSql(userId, planMeanings, now)}
      FROM learning_sessions s
      WHERE s.id = ${sessionId}::uuid
      FOR UPDATE OF s`);
    const row = rows[0];
    if (!row) return undefined;
    const date = (v: string | null) => (v === null ? null : toDate(v));
    const tasks = row.plan?.tasks ?? [];
    return {
      ...row,
      tasks,
      targets: tasks.flatMap((t) => t.targets.map((target): TargetRow => ({ taskId: t.id, ...target }))),
      steps: row.plan?.learnSteps ?? [],
      issuedAt: toDate(row.issuedAt),
      expiresAt: toDate(row.expiresAt),
      receipts: row.receipts.map((r) => ({ ...r, assessedAt: toDate(r.assessedAt) })),
      speaking: new Map<string, SpeakingRow>(row.speaking.map((r) => [r.pronunciationId, {
        ...r, lastAssessedAt: toDate(r.lastAssessedAt), fluentAt: date(r.fluentAt),
      }])),
      speakingSiblings: new Map(Object.entries(row.speakingSiblings)),
      lp: parseLpContext(row),
      loadAsk: row.loadAsk && {
        minutes: row.loadAsk.minutes,
        history: row.loadAsk.history.map((h): LoadAskHistory & { issuedAt: Date } => ({
          ...h, askedAt: h.askedAt === null ? null : toDate(h.askedAt), committedAt: h.committedAt === null ? null : toDate(h.committedAt),
          issuedAt: toDate(h.issuedAt),
        })),
      },
      progress: new Map<string, ProgressRow>(row.progress.map((p) => [p.meaningId, {
        ...p,
        learnedAt: toDate(p.learnedAt!),
        lastReviewedAt: date(p.lastReviewedAt),
        nextReviewAt: toDate(p.nextReviewAt!),
      }])),
    };
  }

  async completeChallenge(tx: Tx, challengeId: string, userId: string, sessionId: string) {
    const completed = await tx
      .update(checkpointChallenges)
      .set({ state: CHECKPOINT_STATE.COMPLETED, completedSessionId: sessionId })
      .where(and(eq(checkpointChallenges.id, challengeId), eq(checkpointChallenges.userId, userId), eq(checkpointChallenges.state, CHECKPOINT_STATE.AVAILABLE)))
      .returning({ id: checkpointChallenges.id });
    return completed.length > 0;
  }

  // One statement writes every commit row; FKs are checked at its end, so CTE order does not matter.
  // learned_at is deliberately never overwritten on conflict.
  // Returns the stored response, so the first answer and every retry are the same JSON.
  // withNeedPractice stores the pre-write count as summary.needPractice.before; settleNeedPractice adds `after`.
  async writeCommit(tx: Tx, input: {
    userId: string; sessionId: string; now: Date; requestHash: string; response: object; data: string;
    withScopeEvents: boolean; withNeedPractice: boolean; withPace: boolean; loadAsked: boolean;
  }) {
    const { userId, sessionId, now, requestHash, response, data, withScopeEvents, withNeedPractice, withPace, loadAsked } = input;
    const events = withScopeEvents ? scopeEventsSql(userId) : sql`${JSON.stringify(NO_SCOPE_EVENTS)}::jsonb`;
    const stored = withNeedPractice
      ? sql`jsonb_set(${JSON.stringify(response)}::jsonb, '{summary,needPractice}', jsonb_build_object('before', ${needPracticeWordsSql(userId, weakSince(now))}, 'after', null))`
      : sql`${JSON.stringify(response)}::jsonb`;
    // Daily only: folds the session's pace sample in and refreshes reviews_per_new_word (docs/adaptive-pacing.md §1).
    const pace = withPace ? sql`
      , cost AS (${newWordCostSql(now, userId)}
      ), pace AS (
        -- load_factor comes only from the learner's feedback.
        INSERT INTO user_learning_pace (user_id, review_ms, review_count, new_ms, new_count, recall_hits, recall_attempts,
          reviews_per_new_word, new_words_measured, policy_version, updated_at)
        SELECT ${userId}::uuid, x.review_ms, x.review_count, x.new_ms, x.new_count, x.recall_hits, x.recall_attempts,
          c.cost, COALESCE(c.words, 0), ${POLICY.pace.version}, ${now}::timestamptz
        FROM p CROSS JOIN jsonb_to_record(p.d->'pace') AS x(
          review_ms float8, review_count float8, new_ms float8, new_count float8, recall_hits float8, recall_attempts float8)
        LEFT JOIN cost c ON true
        ON CONFLICT (user_id) DO UPDATE SET
          review_ms = EXCLUDED.review_ms, review_count = EXCLUDED.review_count,
          new_ms = EXCLUDED.new_ms, new_count = EXCLUDED.new_count,
          recall_hits = EXCLUDED.recall_hits, recall_attempts = EXCLUDED.recall_attempts,
          reviews_per_new_word = EXCLUDED.reviews_per_new_word, new_words_measured = EXCLUDED.new_words_measured,
          policy_version = EXCLUDED.policy_version, updated_at = EXCLUDED.updated_at
      )` : sql``;
    const { rows: [row] } = await tx.execute<{ response: object }>(sql`
      WITH p AS (SELECT ${data}::jsonb AS d),
      speaking AS (
        INSERT INTO user_speaking_progress (user_id, pronunciation_id, status, device_sessions, device_streak, scored_sessions,
          score_avg, last_score, best_score, last_passed, last_assessed_at, fluent_at)
        SELECT ${userId}::uuid, x.pronunciation_id, x.status, x.device_sessions, x.device_streak, x.scored_sessions,
          x.score_avg, x.last_score, x.best_score, x.last_passed, x.last_assessed_at, x.fluent_at
        FROM p, jsonb_to_recordset(p.d->'speaking') AS x(
          pronunciation_id uuid, status varchar, device_sessions int, device_streak smallint, scored_sessions int,
          score_avg numeric, last_score numeric, best_score numeric, last_passed boolean, last_assessed_at timestamptz, fluent_at timestamptz)
        ON CONFLICT (user_id, pronunciation_id) DO UPDATE SET
          status = EXCLUDED.status,
          device_sessions = EXCLUDED.device_sessions,
          device_streak = EXCLUDED.device_streak,
          scored_sessions = EXCLUDED.scored_sessions,
          score_avg = EXCLUDED.score_avg,
          last_score = EXCLUDED.last_score,
          best_score = EXCLUDED.best_score,
          last_passed = EXCLUDED.last_passed,
          last_assessed_at = EXCLUDED.last_assessed_at,
          fluent_at = EXCLUDED.fluent_at
      ), observations AS (
        INSERT INTO memory_observations (session_id, user_id, meaning_id, signal, is_primed, source_task_ids, grade, evidence_weight, observed_at)
        SELECT ${sessionId}::uuid, ${userId}::uuid, x.meaning_id, x.signal, x.is_primed, x.source_task_ids, x.grade, x.evidence_weight, ${now}::timestamptz
        FROM p, jsonb_to_recordset(p.d->'memory') AS x(
          meaning_id uuid, signal varchar, is_primed boolean, source_task_ids jsonb, grade varchar, evidence_weight numeric)
      ), progress AS (
        INSERT INTO user_meaning_progress (
          user_id, meaning_id, learned_at, learned_session_id, last_reviewed_at, next_review_at, stability,
          difficulty, lapse_count, scheduler_version, learned_via_topic_id, learned_level, declared_known)
        SELECT ${userId}::uuid, x.meaning_id, x.learned_at, x.learned_session_id, x.last_reviewed_at, x.next_review_at, x.stability,
               x.difficulty, x.lapse_count, ${SCHEDULER_VERSION}::varchar, x.learned_via_topic_id,
               -- Metrics only (docs/DECISIONS.md "Level fit"); set once, the conflict branch never touches them.
               CASE WHEN x.learned_session_id IS NOT NULL THEN ${scopeLevelSql(userId)} END, COALESCE(x.declared_known, false)
        FROM p, jsonb_to_recordset(p.d->'progress') AS x(
          meaning_id uuid, learned_at timestamptz, learned_session_id uuid, last_reviewed_at timestamptz, next_review_at timestamptz,
          stability numeric, difficulty numeric, lapse_count int, learned_via_topic_id uuid, declared_known boolean)
        ON CONFLICT (user_id, meaning_id) DO UPDATE SET
          last_reviewed_at = EXCLUDED.last_reviewed_at,
          next_review_at = EXCLUDED.next_review_at,
          stability = EXCLUDED.stability,
          difficulty = EXCLUDED.difficulty,
          lapse_count = EXCLUDED.lapse_count,
          scheduler_version = EXCLUDED.scheduler_version,
          version = user_meaning_progress.version + 1
      )${pace}, consumed AS (
        UPDATE speech_assessment_receipts SET consumed_at = ${now}::timestamptz
        WHERE id IN (SELECT jsonb_array_elements_text(p.d->'consumed')::uuid FROM p)
      )
      UPDATE learning_sessions
      SET status = ${SESSION_STATUS.COMMITTED}, committed_at = ${now}::timestamptz,
          commit_request_sha256 = ${requestHash},
          commit_response = ${stored} || jsonb_build_object('scopeEvents', ${events}),
          raw_events = p.d->'rawEvents', result = p.d->'result',
          load_asked_at = ${loadAsked ? now : null}::timestamptz
      FROM p
      WHERE id = ${sessionId}::uuid
      RETURNING learning_sessions.commit_response AS response`);
    return row.response;
  }

  // Runs after the write, so the count includes this commit's observations. Stored in the response, so retries replay it.
  async settleNeedPractice(tx: Tx, sessionId: string, userId: string, now: Date) {
    const { rows: [row] } = await tx.execute<{ response: object }>(sql`
      WITH c AS (SELECT ${needPracticeWordsSql(userId, weakSince(now))} AS after)
      UPDATE learning_sessions
      SET commit_response = jsonb_set(commit_response, '{summary,needPractice,after}', to_jsonb(c.after)),
          result = jsonb_set(result, '{summary,needPracticeAfter}', to_jsonb(c.after))
      FROM c
      WHERE id = ${sessionId}::uuid
      RETURNING learning_sessions.commit_response AS response`);
    return row.response;
  }

  /**
   * The learner's one-tap answer after a Daily (docs/adaptive-pacing.md §4). The first answer is kept and scales
   * load_factor once; a repeat changes nothing. Returns the session's owner, mode, status and the kept answer.
   */
  async recordFeedback(userId: string, sessionId: string, load: PerceivedLoad, now: Date) {
    const { min, max } = POLICY.pace.loadFactor;
    const step = POLICY.pace.loadStep[load];
    const { rows: [row] } = await this.db.execute<{ userId: string; mode: SessionMode; status: string; load: PerceivedLoad | null }>(sql`
      WITH s AS (
        SELECT id, user_id, mode, status, perceived_load FROM learning_sessions WHERE id = ${sessionId}::uuid
      ), upd AS (
        UPDATE learning_sessions SET perceived_load = ${load}
        WHERE id = ${sessionId}::uuid AND user_id = ${userId}::uuid AND mode = ${SESSION_MODE.DAILY}
          AND status = ${SESSION_STATUS.COMMITTED} AND perceived_load IS NULL
        RETURNING id
      ), pace AS (
        INSERT INTO user_learning_pace (user_id, load_factor, policy_version, updated_at)
        SELECT ${userId}::uuid, LEAST(${max}::float8, GREATEST(${min}::float8, ${step}::float8)), ${POLICY.pace.version}, ${now}::timestamptz FROM upd
        ON CONFLICT (user_id) DO UPDATE SET
          load_factor = LEAST(${max}::float8, GREATEST(${min}::float8, user_learning_pace.load_factor * ${step}::float8)),
          updated_at = EXCLUDED.updated_at
      )
      SELECT s.user_id AS "userId", s.mode, s.status,
        CASE WHEN EXISTS (SELECT 1 FROM upd) THEN ${load}::text ELSE s.perceived_load END AS load
      FROM s`);
    return row;
  }

  // Runs after the write so B counts the new schedule. Ends an until_backlog_clear override and re-arms the prompt (§7.2, §7.4).
  async settleBacklog(tx: Tx, userId: string, now: Date) {
    const cleared = sql`${backlogSql(userId, settingsLocale(userId), now)} <= ${POLICY.reviewLoad.backlogStatusThreshold}`;
    await tx.execute(sql`
      WITH settings AS (
        UPDATE user_settings
        SET new_word_override = NULL, new_word_override_mode = NULL, new_word_override_until = NULL
        WHERE user_id = ${userId}::uuid AND new_word_override_mode = ${NEW_WORD_OVERRIDE_MODE.UNTIL_BACKLOG_CLEAR} AND ${cleared}
      )
      UPDATE user_review_load_prompts SET last_prompted_backlog = NULL
      WHERE user_id = ${userId}::uuid AND last_prompted_backlog IS NOT NULL AND ${cleared}`);
  }
}
