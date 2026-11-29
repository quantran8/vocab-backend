import { Inject, Injectable } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import {
  HISTORY_BUCKET, HISTORY_PERIOD, HistoryBucket, HistoryPeriod, JOURNEY_TOPIC_FILTER, SENSE_TIER, SESSION_MODE, SESSION_STATUS,
} from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { DB, Db } from '../../../db/db';
import { topicMeaningsSql } from '../../catalog/repositories/topic-meanings.sql';

export type HistoryDayRow = { date: string; sessions: number; newWords: number; newMeanings: number };
export type HistoryPointRow = { date: string; cumulativeWords: number };
export type HistoryTopicRow = {
  topicId: string | null; title: string | null; iosIcon: string | null; color: string | null; count: number; recentLemmas: string[]; finishedInPeriod: boolean;
};
export type HistoryRow = {
  timeZone: string; weeklySessionGoal: number; today: string; firstDay: string | null;
  weekStart: string; weekEnd: string; periodStart: string; periodEnd: string; bucket: HistoryBucket;
  wordsAtStart: number; wordsAtEnd: number; newMeanings: number; masteredWords: number; activeDays: number; completedSessions: number; reviewedMeanings: number;
  reviewedWords: number; studySessions: number; peakDay: { date: string; sessions: number } | null; typicalDaySessions: number | null;
  goalWeeks: { reached: number; total: number } | null;
  days: HistoryDayRow[]; points: HistoryPointRow[]; recentWords: { wordId: string; lemma: string }[];
  newWordsByTopic: HistoryTopicRow[];
};

/** A Topic id, `none` for words learned outside any Topic, or undefined for every word. */
export type JourneyTopicFilter = string | undefined;

export type JourneyWordRow = {
  wordId: string; lemma: string; meaningTexts: string[]; learnedOn: string; meaningsLearned: number; meaningsTotal: number; mastered: boolean;
};

/** Home names this many of the week's newest words; each topic row names as many of its own. */
const RECENT_WORDS = 3;

const { monthlyBucketsUpToMonths, quarterlyBucketsUpToMonths, dailyChainMinutes } = POLICY.learningHistory;
const { masteryStabilityDays } = POLICY.wordProgress;
const iso = (column: ReturnType<typeof sql>) => sql`to_char(${column}, 'YYYY-MM-DD')`;

/**
 * The learner's zone and goal (`cfg`), each learned Meaning (`learned`), each Word's first learning (`firsts`),
 * committed sessions (`sess`) and the period's local-day bounds (`span`). Shared so every journey figure counts the same way.
 */
const periodCtes = (userId: string, period: HistoryPeriod, now: Date) => sql`
      cfg AS (
        SELECT time_zone AS tz, ui_locale, explanation_locale, weekly_session_goal::int AS goal,
          (${now}::timestamptz AT TIME ZONE time_zone)::date AS today
        FROM user_settings WHERE user_id = ${userId}::uuid
      ), learned AS (
        SELECT p.meaning_id, wt.word_id, p.learned_at AS at, (p.learned_at AT TIME ZONE cfg.tz)::date AS day,
          p.learned_via_topic_id AS topic_id
        FROM cfg, user_meaning_progress p JOIN meanings m ON m.id = p.meaning_id JOIN word_types wt ON wt.id = m.type_id
        WHERE p.user_id = ${userId}::uuid AND p.learned_at <= ${now}::timestamptz
      ), firsts AS (
        -- A Word counts once, when its first Meaning was learned (learned_at is never rewritten), in that Meaning's topic.
        SELECT DISTINCT ON (word_id) word_id, at, day, topic_id FROM learned ORDER BY word_id, at, meaning_id
      ), sess AS (
        SELECT s.id, (s.committed_at AT TIME ZONE cfg.tz)::date AS day, s.committed_at AS at,
          (s.scope_snapshot ->> 'chainsToNewWords')::boolean IS TRUE AS chains
        FROM cfg, learning_sessions s
        WHERE s.user_id = ${userId}::uuid AND s.status = ${SESSION_STATUS.COMMITTED}
          AND s.mode <> ${SESSION_MODE.CHECKPOINT_CHALLENGE} AND s.committed_at <= ${now}::timestamptz
      ), origin AS (
        SELECT cfg.*, LEAST((SELECT min(day) FROM firsts), (SELECT min(day) FROM sess)) AS first_day FROM cfg
      ), span AS (
        SELECT o.*, date_trunc('week', o.today)::date AS week_start,
          CASE WHEN ${period}::text <> ${HISTORY_PERIOD.ALL} THEN ${HISTORY_BUCKET.DAY}::text
               WHEN o.first_day IS NULL OR o.first_day > o.today - make_interval(months => ${monthlyBucketsUpToMonths}::int) THEN ${HISTORY_BUCKET.MONTH}::text
               WHEN o.first_day > o.today - make_interval(months => ${quarterlyBucketsUpToMonths}::int) THEN ${HISTORY_BUCKET.QUARTER}::text
               ELSE ${HISTORY_BUCKET.YEAR}::text END AS unit,
          CASE ${period}::text
            WHEN ${HISTORY_PERIOD.WEEK} THEN date_trunc('week', o.today)::date
            WHEN ${HISTORY_PERIOD.MONTH} THEN date_trunc('month', o.today)::date
            ELSE COALESCE(o.first_day, o.today) END AS period_start,
          CASE ${period}::text
            WHEN ${HISTORY_PERIOD.WEEK} THEN date_trunc('week', o.today)::date + 7
            WHEN ${HISTORY_PERIOD.MONTH} THEN (date_trunc('month', o.today) + interval '1 month')::date
            ELSE o.today + 1 END AS period_end
        FROM origin o
      )`;

/**
 * Per Word in `source` (a CTE with `word_id`, after `periodCtes`): the mastery denominator, how many of it are learned,
 * and whether every one is learned with stability ≥ masteryStabilityDays. The denominator is the Word's core/common
 * (NULL = common) Meanings, learned or visible to the learner; a Word with none falls back to its learned Meanings.
 * Peripheral Meanings never count otherwise, so learning one cannot take mastery away. See docs/word-and-meaning.md.
 */
const wordMasteryCte = (userId: string, now: Date, source: SQL) => sql`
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
              AND (p.meaning_id IS NOT NULL OR m.owner_user_id IS NOT NULL OR EXISTS (SELECT 1 FROM active_meaning_publications a
                WHERE a.meaning_id = m.id AND a.locale = cfg.explanation_locale AND a.recalled_at IS NULL)) AS main) r
          WHERE r.learned OR r.main
          GROUP BY s.word_id
        ) c
      )`;

@Injectable()
export class LearningHistoryRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  // One statement for the whole screen. Dates are the learner's local calendar days (user_settings.time_zone).
  async history(userId: string, period: HistoryPeriod, now: Date) {
    const { rows: [row] } = await this.db.execute<HistoryRow>(sql`
      WITH ${periodCtes(userId, period, now)}, ${wordMasteryCte(userId, now, sql`firsts`)}, grain AS (
        SELECT span.*, CASE span.unit
          WHEN ${HISTORY_BUCKET.DAY} THEN interval '1 day' WHEN ${HISTORY_BUCKET.MONTH} THEN interval '1 month'
          WHEN ${HISTORY_BUCKET.QUARTER} THEN interval '3 months' ELSE interval '1 year' END AS step
        FROM span
      ), buckets AS (
        SELECT b::date AS start_day, (b + g.step)::date AS end_day
        FROM grain g, generate_series(date_trunc(g.unit, g.period_start::timestamp), g.today::timestamp, g.step) b
      ), in_period AS (
        SELECT f.word_id, f.at, f.topic_id, row_number() OVER (PARTITION BY f.topic_id ORDER BY f.at DESC, f.word_id) AS rank
        FROM firsts f, span WHERE f.day >= span.period_start AND f.day < span.period_end
      ), topic_groups AS (
        SELECT ip.topic_id, count(*)::int AS count,
          COALESCE(json_agg(w.lemma ORDER BY ip.at DESC, ip.word_id) FILTER (WHERE ip.rank <= ${RECENT_WORDS}::int), '[]'::json) AS recent
        FROM in_period ip JOIN words w ON w.id = ip.word_id GROUP BY ip.topic_id
      ), reviews AS (
        -- A review is a Meaning with evidence in a session that did not learn it; one per session.
        SELECT mo.session_id, wt.word_id
        FROM memory_observations mo JOIN sess ON sess.id = mo.session_id CROSS JOIN span
        JOIN meanings m ON m.id = mo.meaning_id JOIN word_types wt ON wt.id = m.type_id
        WHERE mo.user_id = ${userId}::uuid AND sess.day >= span.period_start AND sess.day < span.period_end
          AND NOT EXISTS (SELECT 1 FROM user_meaning_progress p
            WHERE p.user_id = mo.user_id AND p.meaning_id = mo.meaning_id AND p.learned_session_id = mo.session_id)
      ), trip_days AS (
        -- One per trip to a results screen: an all-review Daily that the app continued into new words merges into the next one.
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
      ), goal_weeks AS (
        -- Mon–Sun weeks from the period's first studied week; the current one counts only once reached.
        SELECT wk::date + 7 <= g.today AS finished,
          (SELECT count(DISTINCT day) FROM sess WHERE sess.day >= wk::date AND sess.day < wk::date + 7) >= g.goal AS reached
        FROM grain g, generate_series(date_trunc('week', GREATEST(g.period_start, g.first_day)::timestamp),
          LEAST(g.period_end - 1, g.today)::timestamp, interval '1 week') wk
      ), topic_done AS (
        -- Finished as the catalog counts it (learned = total), stamped with the Topic's last learning.
        SELECT x.topic_id, count(DISTINCT x.meaning_id) FILTER (WHERE x.learned_at IS NOT NULL) = count(DISTINCT x.meaning_id) AS complete,
          max(x.learned_at) AS last_at
        FROM (${topicMeaningsSql(userId)}) x
        WHERE x.topic_id IN (SELECT topic_id FROM topic_groups WHERE topic_id IS NOT NULL)
        GROUP BY x.topic_id
      )
      SELECT
        g.tz AS "timeZone", g.goal AS "weeklySessionGoal", ${iso(sql`g.today`)} AS today, ${iso(sql`g.first_day`)} AS "firstDay",
        ${iso(sql`g.week_start`)} AS "weekStart", ${iso(sql`g.week_start + 7`)} AS "weekEnd",
        ${iso(sql`g.period_start`)} AS "periodStart", ${iso(sql`g.period_end`)} AS "periodEnd", g.unit AS bucket,
        (SELECT count(*)::int FROM firsts WHERE day < g.period_start) AS "wordsAtStart",
        (SELECT count(*)::int FROM firsts) AS "wordsAtEnd",
        (SELECT count(*)::int FROM learned WHERE day >= g.period_start AND day < g.period_end) AS "newMeanings",
        (SELECT count(*)::int FROM word_mastery WHERE mastered) AS "masteredWords",
        (SELECT count(DISTINCT day)::int FROM sess WHERE day >= g.period_start AND day < g.period_end) AS "activeDays",
        (SELECT count(*)::int FROM sess WHERE day >= g.period_start AND day < g.period_end) AS "completedSessions",
        (SELECT count(*)::int FROM reviews) AS "reviewedMeanings",
        (SELECT count(DISTINCT word_id)::int FROM reviews) AS "reviewedWords",
        (SELECT COALESCE(sum(sessions), 0)::int FROM trip_days) AS "studySessions",
        (SELECT json_build_object('date', ${iso(sql`day`)}, 'sessions', sessions) FROM trip_days ORDER BY sessions DESC, day DESC LIMIT 1) AS "peakDay",
        (SELECT sessions FROM trip_days GROUP BY sessions ORDER BY count(*) DESC, sessions LIMIT 1) AS "typicalDaySessions",
        CASE WHEN g.first_day IS NOT NULL THEN (SELECT json_build_object(
            'reached', count(*) FILTER (WHERE reached), 'total', count(*) FILTER (WHERE finished OR reached)) FROM goal_weeks)
        END AS "goalWeeks",
        (SELECT COALESCE(json_agg(json_build_object('wordId', r.word_id, 'lemma', w.lemma) ORDER BY r.at DESC, r.word_id), '[]'::json)
         FROM (SELECT word_id, at FROM firsts WHERE day >= g.week_start ORDER BY at DESC, word_id LIMIT ${RECENT_WORDS}::int) r
         JOIN words w ON w.id = r.word_id) AS "recentWords",
        (SELECT json_agg(json_build_object('date', ${iso(sql`d`)},
            'sessions', (SELECT count(*) FROM sess WHERE sess.day = d::date),
            'newWords', (SELECT count(*) FROM firsts WHERE firsts.day = d::date),
            'newMeanings', (SELECT count(*) FROM learned WHERE learned.day = d::date)) ORDER BY d)
         FROM generate_series(g.week_start::timestamp, g.week_start::timestamp + interval '6 days', interval '1 day') d) AS days,
        (SELECT json_agg(json_build_object('date', ${iso(sql`LEAST(b.end_day - 1, g.today)`)},
            'cumulativeWords', (SELECT count(*) FROM firsts WHERE firsts.day < b.end_day)) ORDER BY b.start_day)
         FROM buckets b) AS points,
        (SELECT COALESCE(json_agg(json_build_object(
            'topicId', tg.topic_id, 'title', COALESCE(tl.title, t.title), 'iosIcon', t.ios_icon, 'color', t.color, 'count', tg.count,
            'recentLemmas', tg.recent,
            'finishedInPeriod', COALESCE(td.complete AND (td.last_at AT TIME ZONE g.tz)::date >= g.period_start
              AND (td.last_at AT TIME ZONE g.tz)::date < g.period_end, false)
          ) ORDER BY tg.topic_id IS NULL, tg.count DESC, COALESCE(tl.title, t.title), tg.topic_id), '[]'::json)
         FROM topic_groups tg
         LEFT JOIN topics t ON t.id = tg.topic_id
         LEFT JOIN topic_localizations tl ON tl.topic_id = tg.topic_id AND tl.locale = g.ui_locale
         LEFT JOIN topic_done td ON td.topic_id = tg.topic_id) AS "newWordsByTopic"
      FROM grain g`);
    return row;
  }

  /**
   * Words first learned in the period, newest first, with the meanings of each learned in that period (as the
   * learner reads them, their own edit included). One statement; `total` counts the whole period, or the topic's words.
   */
  async words(userId: string, period: HistoryPeriod, now: Date, limit: number, offset: number, topic: JourneyTopicFilter) {
    const inTopic = topic === undefined ? sql`TRUE`
      : topic === JOURNEY_TOPIC_FILTER.NONE ? sql`f.topic_id IS NULL` : sql`f.topic_id = ${topic}::uuid`;
    const { rows: [row] } = await this.db.execute<{ total: number; items: JourneyWordRow[] | null }>(sql`
      WITH ${periodCtes(userId, period, now)}, chosen AS (
        SELECT f.word_id, f.at, f.day FROM firsts f, span
        WHERE f.day >= span.period_start AND f.day < span.period_end AND ${inTopic}
      ), picked AS (
        SELECT f.word_id, f.at, f.day FROM chosen f
        ORDER BY f.at DESC, f.word_id
        LIMIT ${limit}::int OFFSET ${offset}::int
      ), ${wordMasteryCte(userId, now, sql`picked`)}
      SELECT
        (SELECT count(*)::int FROM chosen) AS total,
        (SELECT json_agg(json_build_object(
            'wordId', pk.word_id, 'lemma', w.lemma, 'learnedOn', ${iso(sql`pk.day`)},
            'meaningsLearned', wm.learned, 'meaningsTotal', wm.total, 'mastered', wm.mastered,
            'meaningTexts', (
              SELECT COALESCE(json_agg(x.text ORDER BY x.at, x.id) FILTER (WHERE x.text IS NOT NULL), '[]'::json)
              FROM (
                SELECT p.meaning_id AS id, p.learned_at AS at,
                  COALESCE(o.content ->> 'meaningText', mp.snapshot ->> 'meaningText') AS text
                FROM user_meaning_progress p
                JOIN meanings m ON m.id = p.meaning_id
                JOIN word_types wt ON wt.id = m.type_id AND wt.word_id = pk.word_id
                JOIN user_settings us ON us.user_id = p.user_id
                LEFT JOIN active_meaning_publications a ON a.meaning_id = p.meaning_id AND a.locale = us.explanation_locale
                LEFT JOIN meaning_publications mp ON mp.id = a.publication_id
                LEFT JOIN user_meaning_overrides o ON o.user_id = p.user_id AND o.meaning_id = p.meaning_id AND o.locale = us.explanation_locale
                WHERE p.user_id = ${userId}::uuid AND p.learned_at <= ${now}::timestamptz
                  AND (p.learned_at AT TIME ZONE span.tz)::date >= span.period_start
                  AND (p.learned_at AT TIME ZONE span.tz)::date < span.period_end
              ) x)
          ) ORDER BY pk.at DESC, pk.word_id)
         FROM picked pk JOIN words w ON w.id = pk.word_id JOIN word_mastery wm ON wm.word_id = pk.word_id) AS items
      FROM span`);
    return { total: row?.total ?? 0, items: row?.items ?? [] };
  }
}
