import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, exists, inArray, or, SQL, sql } from 'drizzle-orm';
import {
  CONTENT_STATUS, NewWordOverrideMode, OrganizedBy, EDITORIAL_STATE, ITEM_STATUS, MEANING_ORIGIN, CHECKPOINT_STATE, NEW_ITEM_KIND, NewItemKind, SPEAKING_STATUS,
} from '../../../common/constants/domain';
import { ApiError } from '../../../common/http/api-error';
import { DB, Db, toDate } from '../../../db/db';
import { practiceItemLocalizations, practiceItemTargets, checkpointChallenges, learningSessions, userMeaningOverrides } from '../../../db/schema';
import { CuratedItem } from '../../practice-resolver/curated';
import { DistractorView, MeaningSnapshot } from '../../practice-resolver/task.types';
import { DECAY, FACTOR } from '../../memory-srs/fsrs';
import { weakMeaningsSql } from '../../review-load/repositories/weak-scope.sql';
import { NewWordOverride } from '../../review-load/domain/review-load';
import type { PaceInputs } from '../../review-load/domain/pace';
import { paceInputsSql, paceUpcomingSql } from '../../review-load/repositories/pace.sql';
import { formStateSql, learnedFormsSql } from '../../speaking/spoken-form.sql';
import {
  backlogSql, CEFR_ARRAY, expansionPoolSql, knownWordSql, pendingCustomWordsSql, remainingNewWordsSql, reviewableSql, scopeLevelSql, scopeTopicsSql, tierRankSql,
} from '../../review-load/repositories/review-scope.sql';

type SnapshotRow = { snapshot: MeaningSnapshot };

export interface SourceTopic { id: string; name: string; personal: boolean }
// speakingOrder: position among the due words by their spoken form's speakingRankSql, for picking Daily recordings.
export type DueTarget = { snapshot: MeaningSnapshot; sourceTopic: SourceTopic | null; speakingOrder: number; stability: number };
// knownMeanings: expansion only, the Word's learned Meanings as the learner sees them. syllables: null when the Word has no data yet.
export type NewTarget = { snapshot: MeaningSnapshot; viaTopicId: string | null; kind: NewItemKind; syllables: string[] | null; knownMeanings: string[] | null };

/** Random practice source (§9); unset means every reviewable learned Meaning. */
export type PracticeFilter = { collectionId: string } | { topicIds: string[] } | { customOnly: true };

export interface Learner {
  proficiencyLevel: string | null;
  /** What new words are ordered by: `proficiencyLevel` in a level collection, else null. */
  scopeLevel: string | null;
  /** The scope collection's division; null before onboarding saved a scope. */
  organizedBy: OrganizedBy | null;
  settings: {
    explanationLocale: string;
    uiLocale: string;
    /** Null in auto mode; withSessionBudget fills it before use. */
    dailyNewWordGoal: number | null;
    sessionMinutes: number | null;
    expandKnownWords: boolean;
    weeklySessionGoal: number;
    reviewsPerSession: number | null;
    dailySpeaking: boolean;
    autoBalanceNewWords: boolean;
    override: NewWordOverride | null;
  };
  activeTopics: { topicId: string }[];
  // Daily only, in Words: unknown Words in scope and in the roadmap; `upcoming` falls due within the pace window.
  budget: { remaining: number; pendingCustom: number; backlog: number; upcoming: number } | null;
  /** Daily only; other modes get the starting pace, which nothing reads. */
  pace: PaceInputs;
}


const uuidList = (ids: string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

const inScope = (rows: SnapshotRow[]) => rows.map((r) => r.snapshot);

// Missed last time, then never tried, then practicing, then fluent; oldest attempt first within each.
const speakingRankSql = sql`
  CASE
    WHEN sp.status = ${SPEAKING_STATUS.PRACTICING} AND NOT sp.last_passed THEN 0
    WHEN sp.status IS NULL THEN 1
    WHEN sp.status = ${SPEAKING_STATUS.PRACTICING} THEN 2
    ELSE 3
  END`;

function practiceSource(userId: string, filter?: PracticeFilter) {
  if (!filter) return reviewableSql(userId, sql`ump.meaning_id`);
  const member = (condition: SQL) => sql`EXISTS (
    SELECT 1 FROM topic_meanings tm_f JOIN topics t_f ON t_f.id = tm_f.topic_id
    WHERE tm_f.meaning_id = ump.meaning_id AND ${condition})`;
  if ('collectionId' in filter) return member(sql`t_f.collection_id = ${filter.collectionId}::uuid`);
  if ('topicIds' in filter) return member(sql`t_f.id IN (${uuidList(filter.topicIds)})`);
  return member(sql`t_f.owner_user_id = ${userId}::uuid`);
}

@Injectable()
export class PlannerRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async insertSession(session: typeof learningSessions.$inferInsert) {
    await this.db.insert(learningSessions).values(session);
  }

  // One round trip; the new-Word and B counts are read only when Daily needs them.
  async loadLearner(userId: string, now: Date, withBudget: boolean): Promise<Learner> {
    const locale = sql`us.explanation_locale`;
    const budget = withBudget
      ? sql`, ${remainingNewWordsSql(userId, locale)} AS remaining, ${pendingCustomWordsSql(userId, locale)} AS "pendingCustom",
          ${backlogSql(userId, locale, now)} AS backlog, ${paceUpcomingSql(userId, locale, now)} AS upcoming,
          ${paceInputsSql(userId, now, sql`us.weekly_session_goal`)} AS pace`
      : sql``;
    const { rows: [row] } = await this.db.execute<{
      proficiencyLevel: string | null; scopeLevel: string | null; organizedBy: OrganizedBy | null; explanationLocale: string; uiLocale: string; dailyNewWordGoal: number | null; weeklySessionGoal: number; reviewsPerSession: number | null; dailySpeaking: boolean;
      sessionMinutes: number | null; expandKnownWords: boolean;
      autoBalanceNewWords: boolean; overrideValue: number | null; overrideMode: NewWordOverrideMode | null; overrideUntil: string | null;
      topicIds: string[]; remaining?: number; pendingCustom?: number; backlog?: number; upcoming?: number; pace?: PaceInputs;
    }>(sql`
      SELECT u.proficiency_level AS "proficiencyLevel", ${scopeLevelSql(userId)} AS "scopeLevel",
        (SELECT c.organized_by FROM user_learning_scope s JOIN collections c ON c.id = s.collection_id WHERE s.user_id = u.id) AS "organizedBy",
        us.explanation_locale AS "explanationLocale", us.ui_locale AS "uiLocale",
        us.daily_new_word_goal AS "dailyNewWordGoal", us.weekly_session_goal AS "weeklySessionGoal",
        us.reviews_per_session AS "reviewsPerSession", us.daily_speaking AS "dailySpeaking",
        us.session_minutes AS "sessionMinutes", us.expand_known_words AS "expandKnownWords",
        us.auto_balance_new_words AS "autoBalanceNewWords", us.new_word_override AS "overrideValue",
        us.new_word_override_mode AS "overrideMode", us.new_word_override_until AS "overrideUntil",
        ARRAY(SELECT uat.topic_id::text FROM user_active_topics uat WHERE uat.user_id = u.id ORDER BY uat.topic_id) AS "topicIds"
        ${budget}
      FROM app_user u JOIN user_settings us ON us.user_id = u.id
      WHERE u.id = ${userId}::uuid`);
    if (!row) throw new ApiError('NOT_FOUND', 'User not found');
    return {
      proficiencyLevel: row.proficiencyLevel,
      scopeLevel: row.scopeLevel,
      organizedBy: row.organizedBy,
      settings: {
        explanationLocale: row.explanationLocale,
        uiLocale: row.uiLocale,
        dailyNewWordGoal: row.dailyNewWordGoal,
        sessionMinutes: row.sessionMinutes,
        expandKnownWords: row.expandKnownWords,
        weeklySessionGoal: row.weeklySessionGoal,
        reviewsPerSession: row.reviewsPerSession,
        dailySpeaking: row.dailySpeaking,
        autoBalanceNewWords: row.autoBalanceNewWords,
        override: row.overrideValue === null || row.overrideMode === null ? null : {
          value: row.overrideValue, mode: row.overrideMode, until: row.overrideUntil === null ? null : toDate(row.overrideUntil),
        },
      },
      activeTopics: row.topicIds.map((topicId) => ({ topicId })),
      budget: withBudget ? { remaining: row.remaining!, pendingCustom: row.pendingCustom!, backlog: row.backlog!, upcoming: row.upcoming! } : null,
      pace: row.pace ?? { stored: null, attendance: { sessions: 0, historyDays: 0 }, weeklySessionGoal: row.weeklySessionGoal },
    };
  }

  // Every reviewable learned Meaning, not only the current scope (D2). The label follows §6.3:
  // a scope topic, then the topic it was learned from, then the first curated membership.
  async dueTargets(userId: string, locale: string, uiLocale: string, now: Date, limit: number): Promise<DueTarget[]> {
    // Lowest FSRS retrievability first: the word most likely forgotten by now leads the session.
    const elapsedDays = sql`GREATEST(0, extract(epoch FROM ${now}::timestamptz - COALESCE(ump.last_reviewed_at, ump.learned_at)) / 86400)`;
    const { rows } = await this.db.execute<{
      snapshot: MeaningSnapshot; topicId: string | null; topicName: string | null; personal: boolean | null; speakingOrder: string; stability: string;
    }>(sql`
      WITH due AS (
        SELECT ump.meaning_id, ump.user_id, ump.learned_via_topic_id, a.publication_id, ump.stability,
          power(1 + ${FACTOR}::float8 * ${elapsedDays} / ump.stability, ${DECAY}::float8) AS retrievability
        FROM user_meaning_progress ump
        JOIN active_meaning_publications a ON a.meaning_id = ump.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
        WHERE ump.user_id = ${userId}::uuid AND ump.next_review_at <= ${now}::timestamptz
          AND ${reviewableSql(userId, sql`ump.meaning_id`)}
        ORDER BY retrievability, ump.meaning_id
        LIMIT ${limit}
      )
      -- Labels and speaking order only for the picked rows; callers compare speakingOrder among them alone.
      SELECT p.snapshot, st.id AS "topicId", st.name AS "topicName", st.personal, d.stability,
        row_number() OVER (ORDER BY ${speakingRankSql}, sp.last_assessed_at NULLS FIRST, d.meaning_id) AS "speakingOrder"
      FROM due d
      JOIN meaning_publications p ON p.id = d.publication_id
      LEFT JOIN LATERAL (
        SELECT t.id, COALESCE(tl.title, t.title) AS name, t.owner_user_id IS NOT NULL AS personal
        FROM topic_meanings tm
        JOIN topics t ON t.id = tm.topic_id
        JOIN collections c ON c.id = t.collection_id
        LEFT JOIN (${scopeTopicsSql(userId)}) st_l ON st_l.topic_id = t.id
        LEFT JOIN topic_localizations tl ON tl.topic_id = t.id AND tl.locale = ${uiLocale}
        WHERE tm.meaning_id = d.meaning_id
          AND (t.owner_user_id = d.user_id OR (t.owner_user_id IS NULL AND t.status = ${CONTENT_STATUS.PUBLISHED}))
        ORDER BY (st_l.topic_id IS NOT NULL) DESC,
          (t.id = d.learned_via_topic_id) IS TRUE DESC,
          t.owner_user_id IS NOT NULL, c.slug, t.slug, tm.curated_rank
        LIMIT 1) st ON true
      LEFT JOIN (${learnedFormsSql(userId)}) f ON f.meaning_id = d.meaning_id
      LEFT JOIN (${formStateSql(userId)}) sp ON sp.form = f.form
      ORDER BY d.retrievability, d.meaning_id`);
    return rows.map((r) => ({
      snapshot: r.snapshot,
      sourceTopic: r.topicId ? { id: r.topicId, name: r.topicName!, personal: r.personal! } : null,
      speakingOrder: Number(r.speakingOrder),
      stability: Number(r.stability),
    }));
  }

  // Goal is per session, not per day: a finished session never blocks the next one.
  // For new words level only orders: at or above it first, nearest first, then easier ones. Expansions below it are skipped.
  // `level` is `Learner.scopeLevel`: a topic collection orders by curated rank alone.
  // Words the learner added come first: they asked for them, and CEFR gap could bury them. Then a Word's scope group
  // (`scopeTopicsSql`): priority topics first, or the learner's topic order when learning topic by topic.
  // New words: one Meaning per unknown Word, its most central tier first. Expansions: one unlearned Meaning per known Word,
  // the roadmap's first (settled or not), else a settled Word's by tier (docs/word-and-meaning.md).
  async newTargets(userId: string, locale: string, level: string | null, goal: number, expansions: { limit: number; expand: boolean; spill: number }): Promise<NewTarget[]> {
    if (goal <= 0 && expansions.limit <= 0) return [];
    const cefrGap = (cefr: SQL) => sql`array_position(${CEFR_ARRAY}, ${cefr}) - array_position(${CEFR_ARRAY}, ${level}::text)`;
    const { rows } = await this.db.execute<NewTarget>(sql`
      WITH st AS (
        ${scopeTopicsSql(userId)}
        UNION ALL
        SELECT uat_p.topic_id, 0 FROM user_active_topics uat_p
        JOIN topics t_p ON t_p.id = uat_p.topic_id AND t_p.owner_user_id = ${userId}::uuid AND t_p.status = ${CONTENT_STATUS.PUBLISHED}
        WHERE uat_p.user_id = ${userId}::uuid
      ), ranked AS (
        SELECT tm.meaning_id, min(tm.curated_rank) AS curated_rank, bool_or(t.owner_user_id IS NOT NULL) AS personal, min(st.grp) AS grp,
          (array_agg(tm.topic_id ORDER BY t.owner_user_id IS NULL, st.grp, tm.curated_rank, tm.topic_id))[1] AS via_topic_id
        FROM topic_meanings tm
        JOIN st ON st.topic_id = tm.topic_id
        JOIN topics t ON t.id = tm.topic_id
        GROUP BY tm.meaning_id
      ), new_words AS (
        -- The window runs before DISTINCT ON: a Word takes the best group of any of its Meanings.
        SELECT DISTINCT ON (wt.word_id) wt.word_id, r.meaning_id, a.publication_id, r.personal, r.via_topic_id, r.curated_rank,
          min(r.grp) OVER (PARTITION BY wt.word_id) AS grp,
          COALESCE(lv.d < 0, false) AS below, COALESCE(abs(lv.d), 0) AS gap
        FROM ranked r
        JOIN active_meaning_publications a ON a.meaning_id = r.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
        JOIN meanings m ON m.id = r.meaning_id
        JOIN word_types wt ON wt.id = m.type_id
        CROSS JOIN LATERAL (SELECT ${cefrGap(sql`m.cefr_level`)} AS d) lv
        WHERE ${goal}::int > 0 AND NOT ${knownWordSql(userId, sql`wt.word_id`)}
        ORDER BY wt.word_id, ${tierRankSql(sql`m.sense_tier`)}, r.personal DESC, below, gap, r.curated_rank, r.meaning_id
      ), expansions AS (
        SELECT DISTINCT ON (e.word_id) e.word_id, e.meaning_id, e.publication_id, e.roadmap AS personal, r.via_topic_id, r.curated_rank,
          e.tier_rank, COALESCE(lv.d < 0, false) AS below, COALESCE(abs(lv.d), 0) AS gap
        FROM (${expansionPoolSql(userId, sql`${locale}`, sql`${expansions.expand}::boolean`, sql`${level}::text`)}) e
        LEFT JOIN ranked r ON r.meaning_id = e.meaning_id
        CROSS JOIN LATERAL (SELECT ${cefrGap(sql`e.cefr_level`)} AS d) lv
        WHERE ${expansions.limit}::int > 0 AND (e.roadmap OR e.settled)
        ORDER BY e.word_id, e.roadmap DESC, e.tier_rank, below, gap, r.curated_rank NULLS LAST, e.meaning_id
      ), exp_picked AS (
        SELECT ${NEW_ITEM_KIND.EXPANSION}::text AS kind, x.word_id, x.publication_id, x.via_topic_id,
          row_number() OVER (ORDER BY x.personal DESC, x.tier_rank, x.below, x.gap, x.curated_rank NULLS LAST, x.meaning_id) AS ord
        FROM expansions x ORDER BY ord LIMIT ${Math.max(expansions.limit, 0)}::int
      ), picked AS (
        -- spill: expansion slots left unfilled become new words (auto mode).
        (SELECT ${NEW_ITEM_KIND.NEW_WORD}::text AS kind, n.word_id, n.publication_id, n.via_topic_id, n.ord
         FROM (SELECT nw.*, row_number() OVER (ORDER BY nw.personal DESC, nw.grp, nw.below, nw.gap, nw.curated_rank, nw.meaning_id) AS ord FROM new_words nw) n
         WHERE n.ord <= ${Math.max(goal, 0)}::int + LEAST(${Math.max(expansions.spill, 0)}::int,
           ${Math.max(expansions.limit, 0)}::int - (SELECT count(*)::int FROM exp_picked)))
        UNION ALL
        SELECT * FROM exp_picked
      )
      SELECT p.snapshot, pk.via_topic_id AS "viaTopicId", pk.kind, w.syllables,
        CASE WHEN pk.kind = ${NEW_ITEM_KIND.EXPANSION}::text THEN ARRAY(
          SELECT COALESCE(o.content->>'meaningText', lp.snapshot->>'meaningText')
          FROM user_meaning_progress ump
          JOIN meanings lm ON lm.id = ump.meaning_id
          JOIN word_types lwt ON lwt.id = lm.type_id AND lwt.word_id = pk.word_id
          JOIN active_meaning_publications la ON la.meaning_id = ump.meaning_id AND la.locale = ${locale}
          JOIN meaning_publications lp ON lp.id = la.publication_id
          LEFT JOIN user_meaning_overrides o ON o.user_id = ump.user_id AND o.meaning_id = ump.meaning_id AND o.locale = ${locale}
          WHERE ump.user_id = ${userId}::uuid
          ORDER BY ump.learned_at, ump.meaning_id) END AS "knownMeanings"
      FROM picked pk
      JOIN meaning_publications p ON p.id = pk.publication_id
      JOIN words w ON w.id = pk.word_id
      ORDER BY pk.kind = ${NEW_ITEM_KIND.EXPANSION}::text, pk.ord`);
    return rows;
  }

  // A filter is an explicit choice, so paused collections apply only to the unfiltered pool (§8).
  async randomTargets(userId: string, locale: string, limit: number, filter?: PracticeFilter) {
    return inScope((await this.db.execute<SnapshotRow>(sql`
      SELECT p.snapshot
      FROM user_meaning_progress ump
      JOIN active_meaning_publications a ON a.meaning_id = ump.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
      JOIN meaning_publications p ON p.id = a.publication_id
      WHERE ump.user_id = ${userId}::uuid AND ${practiceSource(userId, filter)}
      ORDER BY ump.last_reviewed_at NULLS FIRST, ump.meaning_id
      LIMIT ${limit}`)).rows);
  }

  /** True when every filtered collection or topic exists and is published. */
  async filterExists(filter: PracticeFilter) {
    if ('customOnly' in filter) return true;
    const { rows: [row] } = await this.db.execute<{ ok: boolean }>('collectionId' in filter
      ? sql`SELECT EXISTS (SELECT 1 FROM collections WHERE id = ${filter.collectionId}::uuid AND status = ${CONTENT_STATUS.PUBLISHED}) AS ok`
      : sql`SELECT count(*) = ${new Set(filter.topicIds).size}::int AS ok
          FROM topics t JOIN collections c ON c.id = t.collection_id
          WHERE t.id IN (${uuidList(filter.topicIds)}) AND t.status = ${CONTENT_STATUS.PUBLISHED}
            AND c.status = ${CONTENT_STATUS.PUBLISHED} AND t.owner_user_id IS NULL`);
    return row.ok;
  }

  // Rolling window, not lifetime wrong counts (§8.3). Weakest first; ties go to the word practised longest ago.
  async weakTargets(userId: string, locale: string, since: Date, limit: number) {
    return inScope((await this.db.execute<SnapshotRow>(sql`
      SELECT p.snapshot
      FROM (${weakMeaningsSql(userId, since)}) w
      JOIN user_meaning_progress ump ON ump.user_id = ${userId}::uuid AND ump.meaning_id = w.meaning_id
      JOIN active_meaning_publications a ON a.meaning_id = w.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
      JOIN meaning_publications p ON p.id = a.publication_id
      ORDER BY w.weak_ratio DESC, ump.last_reviewed_at NULLS FIRST, w.meaning_id
      LIMIT ${limit}`)).rows);
  }

  async speakingTargets(userId: string, locale: string, limit: number) {
    return inScope((await this.db.execute<SnapshotRow>(sql`
      SELECT x.snapshot FROM (
        SELECT DISTINCT ON (f.form) p.snapshot, ump.meaning_id, sp.last_assessed_at, ${speakingRankSql} AS rank
        FROM user_meaning_progress ump
        JOIN active_meaning_publications a ON a.meaning_id = ump.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
        JOIN meaning_publications p ON p.id = a.publication_id
        JOIN (${learnedFormsSql(userId)}) f ON f.meaning_id = ump.meaning_id
        LEFT JOIN (${formStateSql(userId)}) sp ON sp.form = f.form
        WHERE ump.user_id = ${userId}::uuid AND ${reviewableSql(userId, sql`ump.meaning_id`)}
        ORDER BY f.form, ump.meaning_id) x
      ORDER BY x.rank, x.last_assessed_at NULLS FIRST, x.meaning_id
      LIMIT ${limit}`)).rows);
  }

  async oldestChallenge(userId: string, challengeId?: string) {
    const [challenge] = await this.db
      .select({ id: checkpointChallenges.id })
      .from(checkpointChallenges)
      .where(and(
        eq(checkpointChallenges.userId, userId),
        eq(checkpointChallenges.state, CHECKPOINT_STATE.AVAILABLE),
        challengeId ? eq(checkpointChallenges.id, challengeId) : undefined,
      ))
      .orderBy(asc(checkpointChallenges.sequence))
      .limit(1);
    return challenge;
  }

  async challengeTargets(challengeId: string, locale: string) {
    return inScope((await this.db.execute<SnapshotRow>(sql`
      SELECT p.snapshot
      FROM checkpoint_challenge_meanings w
      JOIN active_meaning_publications a ON a.meaning_id = w.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
      JOIN meaning_publications p ON p.id = a.publication_id
      WHERE w.challenge_id = ${challengeId}::uuid
      ORDER BY w.meaning_id`)).rows);
  }

  // Unreviewed AI text stays out, including AI translations of curated meanings: it reaches only learners who chose it.
  // Shuffle Meanings, then look each up by primary key until `limit` are usable: neither the locale's whole catalog
  // nor its snapshots are read (docs/scalability-review.md §4).
  distractorPool(locale: string, limit: number) {
    return this.db.execute<DistractorView>(sql`
      SELECT p.snapshot->>'wordId' AS "wordId", p.snapshot->>'lemma' AS lemma, p.snapshot->>'meaningText' AS "meaningText"
      FROM (
        SELECT a.publication_id
        FROM (SELECT id, random() AS position FROM meanings ORDER BY position) m
        JOIN active_meaning_publications a ON a.meaning_id = m.id AND a.locale = ${locale} AND a.recalled_at IS NULL
        JOIN meaning_localizations ml ON ml.meaning_id = m.id AND ml.locale = ${locale} AND ml.origin = ${MEANING_ORIGIN.CURATED}
        ORDER BY m.position
        LIMIT ${limit}
      ) s
      JOIN meaning_publications p ON p.id = s.publication_id`).then((r) => r.rows);
  }

  overrides(userId: string, meaningIds: string[], locale: string) {
    return this.db
      .select({ meaningId: userMeaningOverrides.meaningId, content: userMeaningOverrides.content })
      .from(userMeaningOverrides)
      .where(and(
        eq(userMeaningOverrides.userId, userId),
        eq(userMeaningOverrides.locale, locale),
        inArray(userMeaningOverrides.meaningId, meaningIds),
      ));
  }

  async curatedItems(meaningIds: string[], pronunciationIds: string[], locale: string): Promise<CuratedItem[]> {
    if (meaningIds.length === 0 && pronunciationIds.length === 0) return [];
    const items = await this.db.query.practiceItems.findMany({
      where: (item) => and(
        eq(item.status, ITEM_STATUS.PUBLISHED),
        exists(
          this.db.select({ one: sql`1` }).from(practiceItemTargets).where(and(
            eq(practiceItemTargets.practiceItemId, item.id),
            or(inArray(practiceItemTargets.meaningId, meaningIds), inArray(practiceItemTargets.pronunciationId, pronunciationIds)),
          )),
        ),
        exists(
          this.db.select({ one: sql`1` }).from(practiceItemLocalizations).where(and(
            eq(practiceItemLocalizations.practiceItemId, item.id),
            eq(practiceItemLocalizations.locale, locale),
            eq(practiceItemLocalizations.editorialState, EDITORIAL_STATE.APPROVED),
          )),
        ),
      ),
      columns: { id: true, template: true, variant: true, contextCefrLevel: true, sourceContent: true, sourceEvaluation: true },
      with: {
        localizations: { where: (l) => eq(l.locale, locale), columns: { localizedContent: true } },
        targets: { orderBy: (t) => asc(t.ordinal), columns: { meaningId: true, pronunciationId: true } },
      },
    });
    return items.map(({ localizations, ...item }) => ({
      ...item,
      localizedContent: localizations[0].localizedContent,
    }));
  }
}
