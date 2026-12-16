import { SQL, sql } from 'drizzle-orm';
import { SESSION_MODE, SESSION_STATUS } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { upcomingDueSql } from './review-scope.sql';

const P = POLICY.pace;

/** The stored pace row as JSON (a `StoredPace`), or null; commit reads it to fold the session's sample in. */
export const storedPaceSql = (userId: string) => sql`(
  SELECT json_build_object(
    'reviewMs', lp.review_ms, 'reviewCount', lp.review_count, 'newMs', lp.new_ms, 'newCount', lp.new_count,
    'recallHits', lp.recall_hits, 'recallAttempts', lp.recall_attempts, 'loadFactor', lp.load_factor,
    'reviewsPerNewWord', lp.reviews_per_new_word, 'newWordsMeasured', lp.new_words_measured)
  FROM user_learning_pace lp WHERE lp.user_id = ${userId}::uuid)`;

/** Everything `paceProfile` needs (a `PaceInputs`), as one JSON value; attendance is read live because it decays while the learner is away. */
export const paceInputsSql = (userId: string, now: Date, weeklySessionGoal: SQL) => sql`json_build_object(
  'stored', ${storedPaceSql(userId)},
  'attendance', (
    SELECT json_build_object(
      'sessions', count(*) FILTER (WHERE ls.committed_at > ${now}::timestamptz - make_interval(days => ${P.attendanceDays}::int))::int,
      -- GREATEST skips NULL, so a learner without sessions is caught first.
      'historyDays', CASE WHEN count(*) = 0 THEN 0
        ELSE LEAST(${P.attendanceDays}::int, GREATEST(1, ceil(extract(epoch FROM ${now}::timestamptz - min(ls.committed_at)) / 86400)))::int END)
    FROM learning_sessions ls
    WHERE ls.user_id = ${userId}::uuid AND ls.mode = ${SESSION_MODE.DAILY} AND ls.status = ${SESSION_STATUS.COMMITTED}),
  'weeklySessionGoal', ${weeklySessionGoal})`;

export const paceUpcomingSql = (userId: string, locale: SQL, now: Date) => upcomingDueSql(userId, locale, now, P.upcomingDays);

/**
 * Reviews each learner's new words drew in their first `windowDays`, over words learned `windowDays` to `maxAgeDays` ago.
 * "I know this" words are left out; so are observations that did not move the schedule. Restricted to one learner when given.
 */
export const newWordCostSql = (now: Date, userId?: string) => sql`
  SELECT p.user_id, avg((
      SELECT count(*) FROM memory_observations o
      WHERE o.user_id = p.user_id AND o.meaning_id = p.meaning_id AND o.grade IS NOT NULL
        AND o.session_id IS DISTINCT FROM p.learned_session_id
        AND o.observed_at > p.learned_at AND o.observed_at <= p.learned_at + make_interval(days => ${P.newWordCost.windowDays}::int)
    ))::float8 AS cost, count(*)::int AS words
  FROM user_meaning_progress p
  WHERE NOT p.declared_known
    AND p.learned_at <= ${now}::timestamptz - make_interval(days => ${P.newWordCost.windowDays}::int)
    AND p.learned_at > ${now}::timestamptz - make_interval(days => ${P.newWordCost.maxAgeDays}::int)
    ${userId ? sql`AND p.user_id = ${userId}::uuid` : sql``}
  GROUP BY p.user_id`;
