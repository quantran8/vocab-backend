import { Inject, Injectable } from '@nestjs/common';
import { SQL, sql } from 'drizzle-orm';
import { MEMORY_SIGNAL } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';
import { DB, Db } from '../../../db/db';
import { topicMeaningsSql } from '../../catalog/repositories/topic-meanings.sql';
import {
  goalWeeksCte, historyBaseCtes, iso, meaningTextSql, reviewsCte, topicDoneCte, tripDaysCte, wordMasteryCte,
} from '../../learning-history/repositories/history.sql';
import { YearReviewRow } from '../domain/year-review';

const { seasonOpensMonth, seasonClosesMonth, comebackMinForgets } = POLICY.yearReview;
const FAILED = [MEMORY_SIGNAL.FAILED_RECALL, MEMORY_SIGNAL.FAILED_RECOGNITION];
const REMEMBERED = [MEMORY_SIGNAL.UNAIDED_RECALL, MEMORY_SIGNAL.ASSISTED_RECALL, MEMORY_SIGNAL.RECOGNITION_SUCCESS];
const signals = (list: string[]) => sql.join(list.map((s) => sql`${s}::text`), sql`, `);
/** The year whose period holds local day `day`: December counts toward the next year. */
const periodYear = (day: SQL) =>
  sql`(extract(year FROM ${day})::int + CASE WHEN extract(month FROM ${day}) >= ${seasonOpensMonth}::int THEN 1 ELSE 0 END)`;

/** A first learning (`f`, a row of `firsts`) with its Word (`w`), as the first and latest word pages show it. */
const firstWordJson = (userId: string) => sql`json_build_object('wordId', f.word_id, 'lemma', w.lemma,
          'meaningText', ${meaningTextSql(userId, sql`f.meaning_id`, sql`y.explanation_locale`)}, 'learnedOn', ${iso(sql`f.day`)})`;

@Injectable()
export class YearReviewRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * One statement for every page of the year review and the list of years. `year` null means the open season's
   * year (null outside the season). Same counting as the learning journey; dates are the learner's local days.
   * The year Y counts 1/12 of Y−1 to 30/11 of Y (`periodOf`): closed before its season opens, so it never changes.
   */
  async review(userId: string, year: number | null, now: Date) {
    const { rows: [row] } = await this.db.execute<YearReviewRow>(sql`
      WITH ${historyBaseCtes(userId, now)}, target AS (
        SELECT cfg.*, COALESCE(${year}::int, CASE
            WHEN extract(month FROM cfg.today) >= ${seasonOpensMonth}::int THEN extract(year FROM cfg.today)::int
            WHEN extract(month FROM cfg.today) <= ${seasonClosesMonth}::int THEN extract(year FROM cfg.today)::int - 1 END) AS year,
          LEAST((SELECT min(day) FROM firsts), (SELECT min(day) FROM sess)) AS first_day
        FROM cfg
      ), span AS (
        SELECT t.*, make_date(t.year - 1, ${seasonOpensMonth}::int, 1) AS period_start,
          LEAST(make_date(t.year, ${seasonOpensMonth}::int, 1), t.today + 1) AS period_end FROM target t
      ), year_firsts AS (
        SELECT f.* FROM firsts f, span WHERE f.day >= span.period_start AND f.day < span.period_end
      ), year_sess AS (
        SELECT s.* FROM sess s, span WHERE s.day >= span.period_start AND s.day < span.period_end
      ), topic_groups AS (
        SELECT topic_id, count(*)::int AS count FROM year_firsts GROUP BY topic_id
      ), ${reviewsCte(userId)}, ${tripDaysCte(userId, now)}, ${goalWeeksCte(userId)}, ${topicDoneCte(topicMeaningsSql(userId))},
      ${wordMasteryCte(userId, now, sql`firsts`)}, obs AS (
        SELECT mo.meaning_id, mo.observed_at AS at, (mo.observed_at AT TIME ZONE span.tz)::date AS day,
          mo.signal IN (${signals(FAILED)}) AS failed
        FROM memory_observations mo, span
        WHERE mo.user_id = ${userId}::uuid AND mo.observed_at <= ${now}::timestamptz
          AND mo.signal IN (${signals([...FAILED, ...REMEMBERED])})
          AND (mo.observed_at AT TIME ZONE span.tz)::date >= span.period_start AND (mo.observed_at AT TIME ZONE span.tz)::date < span.period_end
      ), comeback AS (
        -- The Meaning forgotten most often in the year whose latest observation of the year was a recall.
        SELECT o.meaning_id, count(*) FILTER (WHERE o.failed)::int AS forgets, max(o.at) AS last_at,
          json_agg(${iso(sql`o.day`)} ORDER BY o.at) FILTER (WHERE o.failed) AS forgotten_on,
          (array_agg(o.failed ORDER BY o.at DESC))[1] AS last_failed
        FROM obs o GROUP BY o.meaning_id
        HAVING count(*) FILTER (WHERE o.failed) >= ${comebackMinForgets}::int
      ), spoken AS (
        SELECT wt.word_id, sp.best_score, sp.last_assessed_at,
          (sp.last_assessed_at AT TIME ZONE span.tz)::date AS assessed_day, (sp.fluent_at AT TIME ZONE span.tz)::date AS fluent_day
        FROM span, user_speaking_progress sp
        JOIN pronunciations pr ON pr.id = sp.pronunciation_id JOIN meanings m ON m.id = pr.meaning_id JOIN word_types wt ON wt.id = m.type_id
        WHERE sp.user_id = ${userId}::uuid AND sp.last_assessed_at <= ${now}::timestamptz
      ), lp_days AS (
        -- scoring_day is a UTC day, as LP is scored.
        SELECT e.scoring_day, e.earned_lp FROM user_effort_days e, span
        WHERE e.user_id = ${userId}::uuid AND e.scoring_day >= span.period_start AND e.scoring_day < span.period_end
      ), best_rank AS (
        SELECT r.week_start, r.rank FROM weekly_rank_snapshots r, span
        WHERE r.user_id = ${userId}::uuid AND r.rank IS NOT NULL AND r.listed_at_close
          AND r.week_start >= span.period_start AND r.week_start < span.period_end
        ORDER BY r.rank, r.week_start DESC LIMIT 1
      ), placed AS (
        SELECT pl.set_id, pl.picture, (pl.placed_at AT TIME ZONE span.tz)::date AS day, pl.placed_at AS at
        FROM puzzle_placements pl, span WHERE pl.user_id = ${userId}::uuid AND pl.placed_at <= ${now}::timestamptz
      ), pictures_done AS (
        -- A picture is complete when every piece is placed, on the day of its last piece.
        SELECT pp.set_id, pp.picture, pp.image_url, pp.names, max(p.at) AS at, max(p.day) AS day
        FROM placed p JOIN puzzle_pictures pp ON pp.set_id = p.set_id AND pp.picture = p.picture
        GROUP BY pp.set_id, pp.picture, pp.image_url, pp.names, pp.pieces
        HAVING count(*) = pp.pieces
      )
      SELECT
        y.tz AS "timeZone", ${iso(sql`y.today`)} AS today, y.year,
        (extract(epoch FROM (y.today + 1)::timestamp AT TIME ZONE y.tz) * 1000)::float8 AS "validUntilMs",
        (SELECT COALESCE(json_agg(json_build_object('year', a.year, 'activeDays', a.days, 'newWords', COALESCE(b.words, 0)) ORDER BY a.year DESC), '[]'::json)
         FROM (SELECT ${periodYear(sql`day`)} AS year, count(DISTINCT day)::int AS days FROM sess GROUP BY 1) a
         LEFT JOIN (SELECT ${periodYear(sql`day`)} AS year, count(*)::int AS words FROM firsts GROUP BY 1) b ON b.year = a.year) AS years,
        (SELECT ${iso(sql`min(day)`)} FROM year_sess) AS "firstStudyDay",
        (SELECT count(DISTINCT day)::int FROM year_sess) AS "activeDays",
        (SELECT count(*)::int FROM year_sess) AS "completedSessions",
        (SELECT COALESCE(sum(sessions), 0)::int FROM trip_days) AS "studySessions",
        (SELECT json_build_object('date', ${iso(sql`day`)}, 'sessions', sessions) FROM trip_days ORDER BY sessions DESC, day DESC LIMIT 1) AS "peakDay",
        (SELECT COALESCE(json_agg(json_build_object('weekStart', ${iso(sql`week_start`)}, 'activeDays', active_days, 'goal', goal,
            'reached', reached) ORDER BY week_start), '[]'::json)
         FROM goal_weeks WHERE active_days > 0) AS weeks,
        (SELECT json_build_object('reached', count(*) FILTER (WHERE reached), 'total', count(*) FILTER (WHERE finished OR reached))
         FROM goal_weeks) AS "goalWeeks",
        (SELECT count(*)::int FROM year_firsts) AS "newWords",
        (SELECT count(*)::int FROM learned l WHERE l.day >= y.period_start AND l.day < y.period_end) AS "newMeanings",
        -- The period's twelve months in order, its first (December) first.
        (SELECT json_agg((SELECT count(*) FROM year_firsts f
            WHERE date_trunc('month', f.day)::date = (y.period_start + make_interval(months => mo))::date)::int ORDER BY mo)
         FROM generate_series(0, 11) mo) AS "monthlyNewWords",
        (SELECT ${firstWordJson(userId)} FROM year_firsts f JOIN words w ON w.id = f.word_id ORDER BY f.at, f.word_id LIMIT 1) AS "firstWord",
        (SELECT ${firstWordJson(userId)} FROM year_firsts f JOIN words w ON w.id = f.word_id ORDER BY f.at DESC, f.word_id DESC LIMIT 1) AS "latestWord",
        (SELECT COALESCE(json_agg(json_build_object(
            'topicId', tg.topic_id, 'title', COALESCE(tl.title, t.title), 'iosIcon', t.ios_icon, 'color', t.color, 'count', tg.count,
            'finishedOn', CASE WHEN td.complete AND (td.last_at AT TIME ZONE y.tz)::date >= y.period_start
              AND (td.last_at AT TIME ZONE y.tz)::date < y.period_end THEN ${iso(sql`(td.last_at AT TIME ZONE y.tz)::date`)} END
          ) ORDER BY tg.topic_id IS NULL, tg.count DESC, COALESCE(tl.title, t.title), tg.topic_id), '[]'::json)
         FROM topic_groups tg
         LEFT JOIN topics t ON t.id = tg.topic_id
         LEFT JOIN topic_localizations tl ON tl.topic_id = tg.topic_id AND tl.locale = y.ui_locale
         LEFT JOIN topic_done td ON td.topic_id = tg.topic_id) AS topics,
        (SELECT json_build_object('wordId', wt.word_id, 'lemma', w.lemma,
            'meaningText', ${meaningTextSql(userId, sql`c.meaning_id`, sql`y.explanation_locale`)},
            'forgottenOn', c.forgotten_on, 'rememberedOn', ${iso(sql`(c.last_at AT TIME ZONE y.tz)::date`)})
         FROM comeback c JOIN meanings m ON m.id = c.meaning_id JOIN word_types wt ON wt.id = m.type_id JOIN words w ON w.id = wt.word_id
         WHERE NOT c.last_failed ORDER BY c.forgets DESC, c.last_at DESC, c.meaning_id LIMIT 1) AS comeback,
        (SELECT count(*)::int FROM reviews) AS "reviewedMeanings",
        (SELECT count(DISTINCT word_id)::int FROM reviews) AS "reviewedWords",
        (SELECT count(*)::int FROM word_mastery WHERE mastered) AS "masteredWords",
        (SELECT json_agg((SELECT count(*) FROM year_sess s WHERE s.issued_hour = h)::int ORDER BY h) FROM generate_series(0, 23) h) AS "startHours",
        (SELECT count(DISTINCT word_id)::int FROM spoken WHERE assessed_day >= y.period_start AND assessed_day < y.period_end) AS "speakingPracticedWords",
        (SELECT count(DISTINCT word_id)::int FROM spoken WHERE fluent_day >= y.period_start AND fluent_day < y.period_end) AS "speakingFluentWords",
        (SELECT json_build_object('wordId', s.word_id, 'lemma', w.lemma, 'score', s.best_score)
         FROM spoken s JOIN words w ON w.id = s.word_id WHERE s.best_score IS NOT NULL
         ORDER BY s.best_score DESC, s.last_assessed_at DESC, s.word_id LIMIT 1) AS "speakingBest",
        (SELECT COALESCE(sum(earned_lp), 0)::int FROM lp_days) AS "earnedLp",
        (SELECT json_build_object('weekStart', ${iso(sql`wk`)}, 'lp', lp) FROM (
           SELECT date_trunc('week', scoring_day)::date AS wk, sum(earned_lp)::int AS lp FROM lp_days GROUP BY 1) x
         WHERE lp > 0 ORDER BY lp DESC, wk DESC LIMIT 1) AS "bestLpWeek",
        (SELECT json_build_object('level', u.tier_level, 'key', u.tier_key, 'unlockedOn', ${iso(sql`(u.unlocked_at AT TIME ZONE y.tz)::date`)})
         FROM user_tier_unlocks u WHERE u.user_id = ${userId}::uuid AND u.tier_level > 0 AND u.unlocked_at <= ${now}::timestamptz
           AND (u.unlocked_at AT TIME ZONE y.tz)::date >= y.period_start AND (u.unlocked_at AT TIME ZONE y.tz)::date < y.period_end
         ORDER BY u.tier_level DESC LIMIT 1) AS "highestTier",
        (SELECT json_build_object('weekStart', ${iso(sql`b.week_start`)}, 'rank', b.rank,
            'listedCount', (SELECT count(*) FROM weekly_rank_snapshots o WHERE o.week_start = b.week_start AND o.listed_at_close AND o.rank IS NOT NULL))
         FROM best_rank b) AS "bestRank",
        (SELECT count(*)::int FROM placed WHERE day >= y.period_start AND day < y.period_end) AS "puzzlePiecesPlaced",
        (SELECT COALESCE(json_agg(json_build_object('setId', d.set_id, 'picture', d.picture, 'imageUrl', d.image_url, 'names', d.names,
            'completedOn', ${iso(sql`d.day`)}) ORDER BY d.at, d.set_id, d.picture), '[]'::json)
         FROM pictures_done d WHERE d.day >= y.period_start AND d.day < y.period_end) AS "puzzlePictures"
      FROM span y`);
    return row;
  }
}
