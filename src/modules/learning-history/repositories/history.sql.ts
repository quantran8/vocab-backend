import { sql, SQL } from 'drizzle-orm';
import { SENSE_TIER, SESSION_MODE, SESSION_STATUS } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { belowLevelSql } from '../../review-load/repositories/review-scope.sql';
import { studyDay, studySessionsFrom } from './study-sessions.sql';

const { dailyChainMinutes } = POLICY.learningHistory;
const { masteryStabilityDays } = POLICY.wordProgress;

export const iso = (column: SQL) => sql`to_char(${column}, 'YYYY-MM-DD')`;

/**
 * The learner's zone and goal (`cfg`), each learned Meaning (`learned`), each Word's first learning (`firsts`)
 * and committed sessions (`sess`). Shared so the journey and the year review count the same way.
 */
export const historyBaseCtes = (userId: string, now: Date) => sql`
      cfg AS (
        SELECT time_zone AS tz, ui_locale, explanation_locale, weekly_session_goal::int AS goal,
          (${now}::timestamptz AT TIME ZONE time_zone)::date AS today,
          (SELECT proficiency_level FROM app_user WHERE id = ${userId}::uuid) AS level
        FROM user_settings WHERE user_id = ${userId}::uuid
      ), learned AS (
        SELECT p.meaning_id, wt.word_id, p.learned_at AS at, (p.learned_at AT TIME ZONE cfg.tz)::date AS day,
          p.learned_via_topic_id AS topic_id
        FROM cfg, user_meaning_progress p JOIN meanings m ON m.id = p.meaning_id JOIN word_types wt ON wt.id = m.type_id
        WHERE p.user_id = ${userId}::uuid AND p.learned_at <= ${now}::timestamptz
      ), firsts AS (
        -- A Word counts once, when its first Meaning was learned (learned_at is never rewritten), in that Meaning's topic.
        SELECT DISTINCT ON (word_id) word_id, meaning_id, at, day, topic_id FROM learned ORDER BY word_id, at, meaning_id
      ), sess AS (
        SELECT s.id, ${studyDay} AS day, s.committed_at AS at,
          extract(hour FROM s.issued_at AT TIME ZONE cfg.tz)::int AS issued_hour,
          (s.scope_snapshot ->> 'chainsToNewWords')::boolean IS TRUE AS chains
        ${studySessionsFrom(userId, now)}
      )`;

/**
 * The CTEs below read `span`, which the caller defines after `historyBaseCtes` with at least
 * tz, ui_locale, today, goal, first_day, period_start and period_end (local days, end exclusive).
 */

/**
 * Per Word in `source` (a CTE with `word_id`, after `historyBaseCtes`): the mastery denominator, how many of it are learned,
 * and whether every one is learned with stability ≥ masteryStabilityDays. The denominator is the Word's core/common
 * (NULL = common) Meanings, learned or visible to the learner, minus unlearned shared ones below the learner's level;
 * a Word with none falls back to its learned Meanings.
 * Peripheral Meanings never count otherwise, so learning one cannot take mastery away. See docs/word-and-meaning.md.
 */
export const wordMasteryCte = (userId: string, now: Date, source: SQL) => sql`
      word_mastery AS (
        SELECT c.word_id,
          CASE WHEN c.main_total > 0 THEN c.main_learned ELSE c.all_learned END AS learned,
          CASE WHEN c.main_total > 0 THEN c.main_total ELSE c.all_learned END AS total,
          CASE WHEN c.main_total > 0 THEN c.main_stable ELSE c.all_stable END AS mastered
        FROM (
          SELECT s.word_id,
            count(*) FILTER (WHERE r.main)::int AS main_total,
            count(*) FILTER (WHERE r.main AND r.learned)::int AS main_learned,
            COALESCE(bool_and(r.stable) FILTER (WHERE r.main), false) AS main_stable,
            count(*) FILTER (WHERE r.learned)::int AS all_learned,
            COALESCE(bool_and(r.stable) FILTER (WHERE r.learned), false) AS all_stable
          FROM cfg, ${source} s
          JOIN word_types wt ON wt.word_id = s.word_id
          JOIN meanings m ON m.type_id = wt.id AND (m.owner_user_id IS NULL OR m.owner_user_id = ${userId}::uuid)
          LEFT JOIN user_meaning_progress p ON p.user_id = ${userId}::uuid AND p.meaning_id = m.id AND p.learned_at <= ${now}::timestamptz
          CROSS JOIN LATERAL (SELECT
            p.meaning_id IS NOT NULL AS learned,
            COALESCE(p.stability >= ${masteryStabilityDays}::numeric, false) AS stable,
            COALESCE(m.sense_tier, ${SENSE_TIER.COMMON}) IN (${SENSE_TIER.CORE}, ${SENSE_TIER.COMMON})
              AND (p.meaning_id IS NOT NULL OR m.owner_user_id IS NOT NULL OR (NOT ${belowLevelSql(sql`m.cefr_level`, sql`cfg.level`)}
                AND EXISTS (SELECT 1 FROM active_meaning_publications a
                  WHERE a.meaning_id = m.id AND a.locale = cfg.explanation_locale AND a.recalled_at IS NULL))) AS main) r
          WHERE r.learned OR r.main
          GROUP BY s.word_id
        ) c
      )`;

/** A review is a Meaning with evidence in a session of the span that did not learn it; one per session. */
export const reviewsCte = (userId: string) => sql`
      reviews AS (
        SELECT mo.session_id, wt.word_id
        FROM memory_observations mo JOIN sess ON sess.id = mo.session_id CROSS JOIN span
        JOIN meanings m ON m.id = mo.meaning_id JOIN word_types wt ON wt.id = m.type_id
        WHERE mo.user_id = ${userId}::uuid AND sess.day >= span.period_start AND sess.day < span.period_end
          AND NOT EXISTS (SELECT 1 FROM user_meaning_progress p
            WHERE p.user_id = mo.user_id AND p.meaning_id = mo.meaning_id AND p.learned_session_id = mo.session_id)
      )`;

/** Study sessions per local day of the span: an all-review Daily that the app continued into new words merges into the next one. */
export const tripDaysCte = (userId: string, now: Date) => sql`
      trip_days AS (
        SELECT s.day, count(*)::int AS sessions FROM sess s, span
        WHERE s.day >= span.period_start AND s.day < span.period_end
          AND NOT (s.chains AND COALESCE((
            SELECT n.mode = ${SESSION_MODE.DAILY} AND n.status = ${SESSION_STATUS.COMMITTED} AND n.committed_at <= ${now}::timestamptz
              AND n.scope_snapshot ->> 'reviewOnly' IS NULL
              AND n.issued_at <= s.at + make_interval(mins => ${dailyChainMinutes}::int)
            FROM learning_sessions n
            WHERE n.user_id = ${userId}::uuid AND n.issued_at >= s.at
            ORDER BY n.issued_at, n.id LIMIT 1), false))
        GROUP BY s.day
      )`;

/**
 * The weekly goal a Mon–Sun week starting on `weekStart` is judged by: the goal set last before the week ended,
 * else the goal before the first recorded change, else today's.
 */
const weekGoalSql = (userId: string, weekStart: SQL) => sql`COALESCE(
          (SELECT c.to_goal FROM weekly_goal_changes c WHERE c.user_id = ${userId}::uuid
             AND (c.changed_at AT TIME ZONE g.tz)::date < ${weekStart} + 7 ORDER BY c.changed_at DESC LIMIT 1),
          (SELECT c.from_goal FROM weekly_goal_changes c WHERE c.user_id = ${userId}::uuid ORDER BY c.changed_at LIMIT 1),
          g.goal)::int`;

/** Mon–Sun weeks from the span's first studied week to today, each counting its whole week of study days. */
export const goalWeeksCte = (userId: string) => sql`
      week_days AS (
        SELECT wk::date AS week_start, wk::date + 7 <= g.today AS finished,
          (SELECT count(DISTINCT day) FROM sess WHERE sess.day >= wk::date AND sess.day < wk::date + 7)::int AS active_days,
          ${weekGoalSql(userId, sql`wk::date`)} AS goal
        FROM span g, generate_series(date_trunc('week', GREATEST(g.period_start, g.first_day)::timestamp),
          LEAST(g.period_end - 1, g.today)::timestamp, interval '1 week') wk
      ), goal_weeks AS (
        -- The current week counts only once reached.
        SELECT week_start, finished, active_days, goal, active_days >= goal AS reached FROM week_days
      )`;

/** Topics of `topic_groups` finished as the catalog counts them (learned = total), stamped with the Topic's last learning. */
export const topicDoneCte = (topicMeanings: SQL) => sql`
      topic_done AS (
        SELECT x.topic_id, count(DISTINCT x.meaning_id) FILTER (WHERE x.learned_at IS NOT NULL) = count(DISTINCT x.meaning_id) AS complete,
          max(x.learned_at) AS last_at
        FROM (${topicMeanings}) x
        WHERE x.topic_id IN (SELECT topic_id FROM topic_groups WHERE topic_id IS NOT NULL)
        GROUP BY x.topic_id
      )`;

/** The Meaning's text as the learner reads it in their explanation locale, their own edit first. */
export const meaningTextSql = (userId: string, meaningId: SQL, locale: SQL) => sql`(
          SELECT COALESCE(o.content ->> 'meaningText', mp.snapshot ->> 'meaningText')
          FROM (SELECT 1) one
          LEFT JOIN active_meaning_publications a ON a.meaning_id = ${meaningId} AND a.locale = ${locale}
          LEFT JOIN meaning_publications mp ON mp.id = a.publication_id
          LEFT JOIN user_meaning_overrides o ON o.user_id = ${userId}::uuid AND o.meaning_id = ${meaningId} AND o.locale = ${locale})`;
