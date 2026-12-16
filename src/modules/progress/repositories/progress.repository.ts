import { Inject, Injectable } from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import {
  CHECKPOINT_STATE, DEFAULT_ACCENT, NewWordOverrideMode, OrganizedBy, SESSION_MODE, SESSION_STATUS, SPEAKING_STATUS, StoredSpeakingStatus,
} from '../../../common/constants/domain';
import { DB, Db } from '../../../db/db';
import { MeaningOverride } from '../../practice-resolver/meaning-override';
import { MeaningSnapshot } from '../../practice-resolver/task.types';
import { needPracticeWordsSql, weakMeaningsSql, weakSince } from '../../review-load/repositories/weak-scope.sql';
import { paceInputsSql, paceUpcomingSql } from '../../review-load/repositories/pace.sql';
import type { PaceInputs } from '../../review-load/domain/pace';
import {
  backlogSql, expansionCountsSql, pendingCustomSql, pendingCustomWordsSql, scopeCountsSql, scopeLevelSql, scopeWordsCte, tierRankSql,
} from '../../review-load/repositories/review-scope.sql';

export type LearnHomeRow = {
  dueCount: number; checkpointAvailable: number; checkpointSessionsDone: number; checkpointSessionsRequired: number; learnedTotal: number;
  remaining: number; pendingCustom: number; remainingNewWords: number; pendingCustomWords: number; remainingExpansions: number; expansionsReady: number;
  topics: {
    topicId: string; remainingNewMeanings: number; remainingNewWords: number; remainingExpansions: number; totalMeanings: number;
    position: number | null; priority: boolean;
  }[];
  organizedBy: OrganizedBy | null; sequential: boolean;
  /** Scope topics the latest Daily finished, while no later Daily was planned. */
  lastCompletedTopicIds: string[] | null;
  dailyNewWordGoal: number | null; reviewsPerSession: number | null; autoBalanceNewWords: boolean;
  sessionMinutes: number | null; dailySpeaking: boolean; expandKnownWords: boolean;
  overrideValue: number | null; overrideMode: NewWordOverrideMode | null; overrideUntil: string | null;
  lastPromptedBacklog: number | null;
  weeklySessionGoal: number; upcomingDue: number; pace: PaceInputs;
};

export type RawMeaningRow = {
  wordId: string;
  meaningId: string;
  snapshot: MeaningSnapshot;
  learnedAt: string | null;
  nextReviewAt: string | null;
  override: MeaningOverride | null;
  lastReviewedAt?: string | null;
  stability?: number | null;
};

export type RawWordMeaningRow = RawMeaningRow & {
  needsPractice: boolean;
  speaking: { status: StoredSpeakingStatus; lastScore: number | null; bestScore: number | null; lastAssessedAt: string } | null;
};

/** The default-accent pronunciation of a publication `p`, as a uuid column. */
const defaultPronunciationSql = sql`(SELECT (e->>'id')::uuid FROM jsonb_array_elements(p.snapshot->'pronunciations') e
  WHERE e->>'accentLocale' = ${DEFAULT_ACCENT} LIMIT 1)`;

const DIACRITICS: Record<string, string> = {
  a: 'àáảãạăằắẳẵặâầấẩẫậ', e: 'èéẻẽẹêềếểễệ', i: 'ìíỉĩị', o: 'òóỏõọôồốổỗộơờớởỡợ', u: 'ùúủũụưừứửữự', y: 'ỳýỷỹỵ', d: 'đ',
};
const FOLD_PAIRS = Object.entries(DIACRITICS).flatMap(([base, marked]) =>
  [...marked, ...marked.toUpperCase()].map((char) => [char, base] as const));
const FOLD_FROM = FOLD_PAIRS.map(([char]) => char).join('');
const FOLD_TO = FOLD_PAIRS.map(([, base]) => base).join('');
const FOLD_MAP = new Map(FOLD_PAIRS);

const foldedColumn = (column: SQL) => sql`translate(lower(${column}), ${FOLD_FROM}, ${FOLD_TO})`;

/** Case- and diacritic-insensitive LIKE pattern; the query's own wildcards match literally. */
const searchPattern = (query: string) => {
  const folded = [...query.normalize('NFC').toLowerCase()].map((char) => FOLD_MAP.get(char) ?? char).join('');
  return `%${folded.replace(/[\\%_]/g, '\\$&')}%`;
};

@Injectable()
export class ProgressRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  // Single statement: the home screen never needs more than one round trip.
  async learnHomeCounts(userId: string, now: Date) {
    const locale = sql`(SELECT explanation_locale FROM user_settings WHERE user_id = ${userId}::uuid)`;
    const { rows: [row] } = await this.db.execute<LearnHomeRow>(sql`
      WITH ${scopeWordsCte(userId, locale)}
      SELECT
        ${backlogSql(userId, locale, now)} AS "dueCount",
        ${paceUpcomingSql(userId, locale, now)} AS "upcomingDue",
        ${paceInputsSql(userId, now, sql`us.weekly_session_goal`)} AS pace,
        us.weekly_session_goal::int AS "weeklySessionGoal",
        (SELECT count(*)::int FROM checkpoint_challenges
         WHERE user_id = ${userId}::uuid AND state = ${CHECKPOINT_STATE.AVAILABLE}) AS "checkpointAvailable",
        -- Legacy counter: no challenge is generated any more, so it stops at the goal.
        (SELECT LEAST(count(DISTINCT p.learned_session_id), (SELECT weekly_session_goal FROM user_settings WHERE user_id = ${userId}::uuid))::int
         FROM user_meaning_progress p
         WHERE p.user_id = ${userId}::uuid AND p.learned_session_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM checkpoint_challenge_meanings m
             JOIN checkpoint_challenges c ON c.id = m.challenge_id
             WHERE c.user_id = p.user_id AND m.meaning_id = p.meaning_id)) AS "checkpointSessionsDone",
        us.weekly_session_goal::int AS "checkpointSessionsRequired",
        (SELECT count(*)::int FROM user_meaning_progress WHERE user_id = ${userId}::uuid) AS "learnedTotal",
        (SELECT ${scopeCountsSql.meanings} FROM scope_words) AS remaining,
        ${pendingCustomSql(userId, locale)} AS "pendingCustom",
        (SELECT ${scopeCountsSql.words} FROM scope_words) AS "remainingNewWords",
        ${pendingCustomWordsSql(userId, locale)} AS "pendingCustomWords",
        ex.remaining AS "remainingExpansions",
        ex.ready AS "expansionsReady",
        (SELECT COALESCE(json_agg(json_build_object('topicId', x.topic_id, 'remainingNewMeanings', x.remaining, 'remainingNewWords', x.new_words,
            'remainingExpansions', x.expansions, 'totalMeanings', x.total,
            'position', (SELECT uat.position FROM user_active_topics uat WHERE uat.user_id = ${userId}::uuid AND uat.topic_id = x.topic_id),
            'priority', EXISTS (SELECT 1 FROM user_priority_topics pt WHERE pt.user_id = ${userId}::uuid AND pt.topic_id = x.topic_id))
          ORDER BY x.topic_id), '[]'::json)
         FROM (
           SELECT topic_id, count(DISTINCT meaning_id)::int AS total, ${scopeCountsSql.meanings} AS remaining, ${scopeCountsSql.words} AS new_words,
             -- A topic Meaning of a known Word is an expansion of any tier, but only while the toggle is on.
             (count(DISTINCT meaning_id) FILTER (WHERE known AND NOT learned AND us.expand_known_words))::int AS expansions
           FROM scope_words
           GROUP BY topic_id) x) AS topics,
        us.daily_new_word_goal::int AS "dailyNewWordGoal", us.reviews_per_session::int AS "reviewsPerSession", us.auto_balance_new_words AS "autoBalanceNewWords",
        us.session_minutes::int AS "sessionMinutes", us.daily_speaking AS "dailySpeaking", us.expand_known_words AS "expandKnownWords",
        us.new_word_override::int AS "overrideValue", us.new_word_override_mode AS "overrideMode", us.new_word_override_until AS "overrideUntil",
        (SELECT last_prompted_backlog FROM user_review_load_prompts WHERE user_id = ${userId}::uuid) AS "lastPromptedBacklog",
        c.organized_by AS "organizedBy", COALESCE(s.sequential, false) AS sequential,
        (SELECT CASE WHEN ls.status = ${SESSION_STATUS.COMMITTED} THEN ls.commit_response->'scopeEvents'->'completedTopicIds' END
         FROM learning_sessions ls WHERE ls.user_id = ${userId}::uuid AND ls.mode = ${SESSION_MODE.DAILY}
         -- Ids are UUID v7, so they break a tie in the same instant by creation order.
         ORDER BY ls.issued_at DESC, ls.id DESC LIMIT 1) AS "lastCompletedTopicIds"
      FROM user_settings us
      LEFT JOIN user_learning_scope s ON s.user_id = us.user_id
      LEFT JOIN collections c ON c.id = s.collection_id
      CROSS JOIN LATERAL (${expansionCountsSql(userId, locale, sql`us.expand_known_words`, scopeLevelSql(userId))}) ex
      WHERE us.user_id = ${userId}::uuid`);
    return row;
  }

  async learnedWordsPage(userId: string, limit: number, offset: number, query?: string) {
    const matches = query
      ? sql`bool_or(${foldedColumn(sql`snapshot->>'lemma'`)} LIKE ${searchPattern(query)}
          OR ${foldedColumn(sql`COALESCE(override->>'meaningText', snapshot->>'meaningText')`)} LIKE ${searchPattern(query)})`
      : sql`true`;
    // The publication join sits inside `learned` so a page is always full while more words remain.
    const { rows } = await this.db.execute<RawMeaningRow & { meaningCount: number; senses: Pick<RawMeaningRow, 'snapshot' | 'override'>[] }>(sql`
      WITH learned AS (
        SELECT ump.meaning_id, ump.learned_at, ump.next_review_at, wt.word_id, p.snapshot, o.content AS override
        FROM user_meaning_progress ump
        JOIN meanings m ON m.id = ump.meaning_id
        JOIN word_types wt ON wt.id = m.type_id
        JOIN user_settings s ON s.user_id = ump.user_id
        JOIN active_meaning_publications a ON a.meaning_id = ump.meaning_id AND a.locale = s.explanation_locale
        JOIN meaning_publications p ON p.id = a.publication_id
        LEFT JOIN user_meaning_overrides o ON o.user_id = ump.user_id AND o.meaning_id = ump.meaning_id AND o.locale = s.explanation_locale
        WHERE ump.user_id = ${userId}::uuid
      ), page AS (
        SELECT word_id, max(learned_at) AS last_learned
        FROM learned GROUP BY word_id HAVING ${matches}
        ORDER BY last_learned DESC, word_id LIMIT ${limit} OFFSET ${offset}
      ), totals AS (
        -- Same visibility as wordMeanings, so the count matches the word detail.
        SELECT page.word_id, count(*)::int AS meaning_count,
               jsonb_agg(jsonb_build_object('snapshot', p.snapshot, 'override', o.content)) AS senses
        FROM page
        JOIN word_types wt ON wt.word_id = page.word_id
        JOIN meanings m ON m.type_id = wt.id
        JOIN user_settings s ON s.user_id = ${userId}::uuid
        JOIN active_meaning_publications a ON a.meaning_id = m.id AND a.locale = s.explanation_locale
        JOIN meaning_publications p ON p.id = a.publication_id
        LEFT JOIN user_meaning_progress ump ON ump.meaning_id = m.id AND ump.user_id = s.user_id
        LEFT JOIN user_meaning_overrides o ON o.user_id = s.user_id AND o.meaning_id = m.id AND o.locale = s.explanation_locale
        WHERE (a.recalled_at IS NULL OR ump.user_id IS NOT NULL)
          AND (m.owner_user_id IS NULL OR m.owner_user_id = s.user_id)
        GROUP BY page.word_id
      )
      SELECT l.word_id AS "wordId", l.meaning_id AS "meaningId", l.snapshot, l.override,
             l.learned_at AS "learnedAt", l.next_review_at AS "nextReviewAt", t.meaning_count AS "meaningCount", t.senses
      FROM learned l
      JOIN page ON page.word_id = l.word_id
      JOIN totals t ON t.word_id = l.word_id
      ORDER BY page.last_learned DESC, l.word_id, l.learned_at`);
    return rows;
  }

  /** One statement; needPracticeWords is the Weak definition (weak-scope.sql.ts). */
  async wordStats(userId: string, now: Date) {
    const { rows: [row] } = await this.db.execute<{ learnedWords: number; needPracticeWords: number; fluentWords: number }>(sql`
      WITH learned AS (
        SELECT wt.word_id, ${defaultPronunciationSql} AS pronunciation_id
        FROM user_meaning_progress ump
        JOIN meanings m ON m.id = ump.meaning_id
        JOIN word_types wt ON wt.id = m.type_id
        JOIN user_settings s ON s.user_id = ump.user_id
        JOIN active_meaning_publications a ON a.meaning_id = ump.meaning_id AND a.locale = s.explanation_locale
        JOIN meaning_publications p ON p.id = a.publication_id
        WHERE ump.user_id = ${userId}::uuid)
      SELECT count(DISTINCT l.word_id)::int AS "learnedWords",
        ${needPracticeWordsSql(userId, weakSince(now))} AS "needPracticeWords",
        (count(DISTINCT l.word_id) FILTER (WHERE sp.status = ${SPEAKING_STATUS.FLUENT}))::int AS "fluentWords"
      FROM learned l
      LEFT JOIN user_speaking_progress sp ON sp.user_id = ${userId}::uuid AND sp.pronunciation_id = l.pronunciation_id`);
    return row;
  }

  async wordMeanings(userId: string, wordId: string, now: Date) {
    const { rows } = await this.db.execute<RawWordMeaningRow>(sql`
        WITH weak AS (${weakMeaningsSql(userId, weakSince(now))})
        SELECT wt.word_id AS "wordId", m.id AS "meaningId", p.snapshot, o.content AS override,
               ump.learned_at AS "learnedAt", ump.next_review_at AS "nextReviewAt",
               ump.last_reviewed_at AS "lastReviewedAt", ump.stability::float8 AS stability,
               m.id IN (SELECT meaning_id FROM weak) AS "needsPractice",
               CASE WHEN sp.user_id IS NOT NULL THEN json_build_object(
                 'status', sp.status, 'lastScore', sp.last_score::float8, 'bestScore', sp.best_score::float8, 'lastAssessedAt', sp.last_assessed_at)
               END AS speaking
        FROM word_types wt
        JOIN meanings m ON m.type_id = wt.id
        JOIN user_settings s ON s.user_id = ${userId}::uuid
        JOIN active_meaning_publications a ON a.meaning_id = m.id AND a.locale = s.explanation_locale
        JOIN meaning_publications p ON p.id = a.publication_id
        LEFT JOIN user_meaning_progress ump ON ump.meaning_id = m.id AND ump.user_id = s.user_id
        LEFT JOIN user_meaning_overrides o ON o.user_id = s.user_id AND o.meaning_id = m.id AND o.locale = s.explanation_locale
        LEFT JOIN user_speaking_progress sp ON sp.user_id = s.user_id AND sp.pronunciation_id = ${defaultPronunciationSql}
        WHERE wt.word_id = ${wordId}::uuid AND (a.recalled_at IS NULL OR ump.user_id IS NOT NULL)
          AND (m.owner_user_id IS NULL OR m.owner_user_id = s.user_id)
        ORDER BY ${tierRankSql(sql`m.sense_tier`)}, m.id`);
    return rows;
  }
}
