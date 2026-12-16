import { SQL, sql } from 'drizzle-orm';
import { CEFR_LEVELS, CONTENT_STATUS, NEW_WORDS_BLOCKED_REASON, ORGANIZED_BY, SENSE_TIER } from '../../../common/constants/domain';
import { POLICY } from '../../../config/policy';

// Fragments shared by planner, learn-home, commit and the journey screens so R, C and B mean the same everywhere.
// `userId` is a bound uuid string; `locale` and column refs are SQL so callers can pass a column or a parameter.

/**
 * Catalog topics in the learner's scope, with `grp`, the order their new words come in (lower first).
 * A level collection's scope is the whole collection, `user_priority_topics` first; a topic collection's is the chosen topics,
 * in the learner's order when `sequential` is on.
 */
export const scopeTopicsSql = (userId: string) => sql`
  SELECT t_st.id AS topic_id,
    CASE WHEN c_st.organized_by = ${ORGANIZED_BY.LEVEL} THEN (pt_st.topic_id IS NULL)::int
      WHEN s_st.sequential THEN COALESCE(uat_st.position, 0) ELSE 0 END AS grp
  FROM user_learning_scope s_st
  JOIN collections c_st ON c_st.id = s_st.collection_id
  JOIN topics t_st ON t_st.collection_id = s_st.collection_id AND t_st.owner_user_id IS NULL AND t_st.status = ${CONTENT_STATUS.PUBLISHED}
  LEFT JOIN user_active_topics uat_st ON uat_st.user_id = s_st.user_id AND uat_st.topic_id = t_st.id
  LEFT JOIN user_priority_topics pt_st ON pt_st.user_id = s_st.user_id AND pt_st.topic_id = t_st.id
  WHERE s_st.user_id = ${userId}::uuid AND (c_st.organized_by = ${ORGANIZED_BY.LEVEL} OR uat_st.topic_id IS NOT NULL)`;

/** The level new words are ordered by: the learner's, but only in a level collection; a topic collection ignores it. */
export const scopeLevelSql = (userId: string) => sql`(
  SELECT u_lv.proficiency_level FROM app_user u_lv
  JOIN user_learning_scope s_lv ON s_lv.user_id = u_lv.id
  JOIN collections c_lv ON c_lv.id = s_lv.collection_id AND c_lv.organized_by = ${ORGANIZED_BY.LEVEL}
  WHERE u_lv.id = ${userId}::uuid)`;

/** (topic_id, meaning_id) of shared Meanings with a live publication in the learner's scope topics. */
export const scopeMembershipSql = (userId: string, locale: SQL) => sql`
  SELECT st.topic_id, tm.meaning_id
  FROM (${scopeTopicsSql(userId)}) st
  JOIN topic_meanings tm ON tm.topic_id = st.topic_id
  JOIN meanings m ON m.id = tm.meaning_id AND m.owner_user_id IS NULL
  JOIN active_meaning_publications a ON a.meaning_id = tm.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL`;

/** Meanings in the learner's own roadmap topic with a live publication. */
export const customMembershipSql = (userId: string, locale: SQL) => sql`
  SELECT tm.meaning_id
  FROM topics t
  JOIN topic_meanings tm ON tm.topic_id = t.id
  JOIN active_meaning_publications a ON a.meaning_id = tm.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
  WHERE t.owner_user_id = ${userId}::uuid`;

export const unlearnedSql = (userId: string, meaningId: SQL) => sql`NOT EXISTS (
  SELECT 1 FROM user_meaning_progress ump_l WHERE ump_l.user_id = ${userId}::uuid AND ump_l.meaning_id = ${meaningId})`;

/** True when the learner has learned at least one Meaning of Word `wordId`. */
export const knownWordSql = (userId: string, wordId: SQL) => sql`EXISTS (
  SELECT 1 FROM user_meaning_progress ump_w
  JOIN meanings m_w ON m_w.id = ump_w.meaning_id
  JOIN word_types wt_w ON wt_w.id = m_w.type_id
  WHERE ump_w.user_id = ${userId}::uuid AND wt_w.word_id = ${wordId})`;

/** Known Words; `settled` when every learned Meaning has stability ≥ senseUnlockStabilityDays. */
export const knownWordsSql = (userId: string) => sql`
  SELECT wt_k.word_id, bool_and(ump_k.stability >= ${POLICY.wordProgress.senseUnlockStabilityDays}::numeric) AS settled
  FROM user_meaning_progress ump_k
  JOIN meanings m_k ON m_k.id = ump_k.meaning_id
  JOIN word_types wt_k ON wt_k.id = m_k.type_id
  WHERE ump_k.user_id = ${userId}::uuid
  GROUP BY wt_k.word_id`;

export const CEFR_ARRAY = sql`ARRAY[${sql.join(CEFR_LEVELS.map((l) => sql`${l}`), sql`, `)}]::text[]`;

/** True when `cefr` is below the learner's `level`; false when either is NULL. */
export const belowLevelSql = (cefr: SQL, level: SQL) =>
  sql`COALESCE(array_position(${CEFR_ARRAY}, ${cefr}) < array_position(${CEFR_ARRAY}, ${level}), false)`;

/** 0 core, 1 common (NULL counts as common), 2 peripheral. */
export const tierRankSql = (tier: SQL) =>
  sql`CASE COALESCE(${tier}, ${SENSE_TIER.COMMON}) WHEN ${SENSE_TIER.CORE} THEN 0 WHEN ${SENSE_TIER.COMMON} THEN 1 ELSE 2 END`;

/**
 * Unlearned Meanings of known Words that Daily may teach as expansions, settled or not:
 * the learner's roadmap always; with `expand`, any shared one in a scope topic and shared core/common ones
 * not below `level` (`scopeLevelSql`; NULL keeps them all) (docs/word-and-meaning.md). The learner's own private Meaning counts only while it is in the roadmap.
 */
export const expansionPoolSql = (userId: string, locale: SQL, expand: SQL, level: SQL) => sql`
  SELECT m_e.id AS meaning_id, kw.word_id, kw.settled, a_e.publication_id, m_e.cefr_level,
    ${tierRankSql(sql`m_e.sense_tier`)} AS tier_rank, rm.meaning_id IS NOT NULL AS roadmap
  FROM (${knownWordsSql(userId)}) kw
  JOIN word_types wt_e ON wt_e.word_id = kw.word_id
  JOIN meanings m_e ON m_e.type_id = wt_e.id AND (m_e.owner_user_id IS NULL OR m_e.owner_user_id = ${userId}::uuid)
  JOIN active_meaning_publications a_e ON a_e.meaning_id = m_e.id AND a_e.locale = ${locale} AND a_e.recalled_at IS NULL
  -- Both sets are small: joined once instead of an EXISTS per known Word's Meaning (docs/scalability-review.md, item 4).
  LEFT JOIN (SELECT DISTINCT tm_r.meaning_id FROM topic_meanings tm_r JOIN topics t_r ON t_r.id = tm_r.topic_id
    WHERE t_r.owner_user_id = ${userId}::uuid) rm ON rm.meaning_id = m_e.id
  LEFT JOIN (SELECT DISTINCT tm_a.meaning_id FROM topic_meanings tm_a
    JOIN (${scopeTopicsSql(userId)}) st_a ON st_a.topic_id = tm_a.topic_id) tp ON tp.meaning_id = m_e.id
  WHERE ${unlearnedSql(userId, sql`m_e.id`)}
    AND (rm.meaning_id IS NOT NULL OR (${expand} AND m_e.owner_user_id IS NULL
      AND (tp.meaning_id IS NOT NULL OR (m_e.sense_tier IS DISTINCT FROM ${SENSE_TIER.PERIPHERAL}
        AND NOT ${belowLevelSql(sql`m_e.cefr_level`, level)}))))`;

/** Distinct unknown Words among the Meanings of `membership` (rows with a `meaning_id`). */
const newWordsInSql = (userId: string, membership: SQL) => sql`(
  SELECT count(DISTINCT wt_n.word_id)::int FROM (${membership}) mb
  JOIN meanings m_n ON m_n.id = mb.meaning_id
  JOIN word_types wt_n ON wt_n.id = m_n.type_id
  WHERE NOT ${knownWordSql(userId, sql`wt_n.word_id`)})`;

/** Unknown Words with a scope Meaning; what Daily can still teach as new words. */
export const remainingNewWordsSql = (userId: string, locale: SQL) => newWordsInSql(userId, scopeMembershipSql(userId, locale));

/** Unknown Words in the learner's own roadmap. */
export const pendingCustomWordsSql = (userId: string, locale: SQL) => newWordsInSql(userId, customMembershipSql(userId, locale));

/**
 * Both expansion counts from one pass over `expansionPoolSql`: `remaining`, the Meanings Daily may still teach as
 * expansions before the settled check, and `ready`, the known Words Daily can expand now (roadmap or settled), as
 * `newTargets` picks them.
 */
export const expansionCountsSql = (userId: string, locale: SQL, expand: SQL, level: SQL) => sql`
  SELECT count(*)::int AS remaining, (count(DISTINCT ep.word_id) FILTER (WHERE ep.roadmap OR ep.settled))::int AS ready
  FROM (${expansionPoolSql(userId, locale, expand, level)}) ep`;

/**
 * CTE `scope_words`: one row per scope topic Meaning with its Word, `learned` (the Meaning) and `known` (the Word).
 * A screen that needs R in several shapes reads the scope once through it, then counts with `scopeCountsSql`.
 */
export const scopeWordsCte = (userId: string, locale: SQL) => sql`
  known_words AS MATERIALIZED (${knownWordsSql(userId)}),
  scope_words AS MATERIALIZED (
    SELECT sm.topic_id, sm.meaning_id, wt_s.word_id, ump_s.meaning_id IS NOT NULL AS learned, kw_s.word_id IS NOT NULL AS known
    FROM (${scopeMembershipSql(userId, locale)}) sm
    JOIN meanings m_s ON m_s.id = sm.meaning_id
    JOIN word_types wt_s ON wt_s.id = m_s.type_id
    LEFT JOIN user_meaning_progress ump_s ON ump_s.user_id = ${userId}::uuid AND ump_s.meaning_id = sm.meaning_id
    LEFT JOIN known_words kw_s ON kw_s.word_id = wt_s.word_id)`;

/** R over `scope_words`: distinct Meanings not learned yet, and unknown Words (as `remainingNewWordsSql`). */
export const scopeCountsSql = {
  meanings: sql`(count(DISTINCT meaning_id) FILTER (WHERE NOT learned))::int`,
  words: sql`(count(DISTINCT word_id) FILTER (WHERE NOT known))::int`,
};

/** C: the learner's own words not learned yet. */
export const pendingCustomSql = (userId: string, locale: SQL) => sql`(
  SELECT count(DISTINCT cm.meaning_id)::int FROM (${customMembershipSql(userId, locale)}) cm
  WHERE ${unlearnedSql(userId, sql`cm.meaning_id`)})`;

/**
 * A learned Meaning leaves review only when it is in a paused collection,
 * not in the active collection and not one of the learner's own words (§8),
 * or when it was learned from the roadmap and then deleted from it (docs/FRONTEND_FLOW.md §11.4).
 */
export const reviewableSql = (userId: string, meaningId: SQL) => sql`(
  (NOT EXISTS (
    SELECT 1 FROM topic_meanings tm_p
    JOIN topics t_p ON t_p.id = tm_p.topic_id
    JOIN user_collection_review_pauses rp ON rp.collection_id = t_p.collection_id AND rp.user_id = ${userId}::uuid
    WHERE tm_p.meaning_id = ${meaningId})
   AND NOT EXISTS (
    SELECT 1 FROM user_meaning_progress ump_d
    JOIN topics t_d ON t_d.id = ump_d.learned_via_topic_id AND t_d.owner_user_id = ${userId}::uuid
    WHERE ump_d.user_id = ${userId}::uuid AND ump_d.meaning_id = ${meaningId}
      AND NOT EXISTS (SELECT 1 FROM topic_meanings tm_d WHERE tm_d.topic_id = t_d.id AND tm_d.meaning_id = ${meaningId})))
  OR EXISTS (
    SELECT 1 FROM topic_meanings tm_k
    JOIN topics t_k ON t_k.id = tm_k.topic_id
    LEFT JOIN user_learning_scope s_k ON s_k.user_id = ${userId}::uuid
    WHERE tm_k.meaning_id = ${meaningId}
      AND (t_k.collection_id = s_k.collection_id OR t_k.owner_user_id = ${userId}::uuid)))`;

/** B: reviewable Meanings due at `now` that the planner can issue in `locale`. */
export const backlogSql = (userId: string, locale: SQL, now: Date) => sql`(
  SELECT count(*)::int FROM user_meaning_progress ump_b
  JOIN active_meaning_publications a_b ON a_b.meaning_id = ump_b.meaning_id AND a_b.locale = ${locale} AND a_b.recalled_at IS NULL
  WHERE ump_b.user_id = ${userId}::uuid AND ump_b.next_review_at <= ${now}::timestamptz
    AND ${reviewableSql(userId, sql`ump_b.meaning_id`)})`;

/** Reviewable Meanings that fall due within `days` after `now`, with the same filters as B; drives the pace (docs/adaptive-pacing.md §3). */
export const upcomingDueSql = (userId: string, locale: SQL, now: Date, days: number) => sql`(
  SELECT count(*)::int FROM user_meaning_progress ump_u
  JOIN active_meaning_publications a_u ON a_u.meaning_id = ump_u.meaning_id AND a_u.locale = ${locale} AND a_u.recalled_at IS NULL
  WHERE ump_u.user_id = ${userId}::uuid AND ump_u.next_review_at > ${now}::timestamptz
    AND ump_u.next_review_at <= ${now}::timestamptz + make_interval(days => ${days}::int)
    AND ${reviewableSql(userId, sql`ump_u.meaning_id`)})`;

/** Why Daily has no new words at all (R and C are both 0; EXISTS stops at the first unlearned Meaning); checkpoint_gate is reserved because nothing gates Daily. */
export const newWordsBlockedSql = (userId: string, locale: SQL) => sql`
  CASE WHEN NOT EXISTS (SELECT 1 FROM (${scopeMembershipSql(userId, locale)}) sm WHERE ${unlearnedSql(userId, sql`sm.meaning_id`)})
    AND NOT EXISTS (SELECT 1 FROM (${customMembershipSql(userId, locale)}) cm WHERE ${unlearnedSql(userId, sql`cm.meaning_id`)})
    THEN ${NEW_WORDS_BLOCKED_REASON.SCOPE_EXHAUSTED}::text END`;
