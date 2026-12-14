import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, sql } from 'drizzle-orm';
import { CONTENT_STATUS } from '../../../common/constants/domain';
import { DB, Db } from '../../../db/db';
import { userSettings } from '../../../db/schema';
import { CEFR_ARRAY, knownWordsSql, tierRankSql } from '../../review-load/repositories/review-scope.sql';
import { COUNT_GRAIN, CountRow } from '../domain/catalog-counts';

@Injectable()
export class CatalogRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async locales(userId: string) {
    return this.db.query.userSettings.findFirst({
      where: eq(userSettings.userId, userId), columns: { uiLocale: true, explanationLocale: true },
    });
  }

  listPublished(locale: string) {
    return this.db.query.collections.findMany({
      where: (c) => eq(c.status, CONTENT_STATUS.PUBLISHED),
      orderBy: (c) => asc(c.slug),
      columns: { id: true, slug: true, title: true, color: true, organizedBy: true },
      with: {
        localizations: {
          where: (l) => eq(l.locale, locale),
          columns: { title: true, description: true },
        },
        topics: {
          where: (t) => eq(t.status, CONTENT_STATUS.PUBLISHED),
          orderBy: (t) => asc(t.slug),
          columns: { id: true, slug: true, title: true, iosIcon: true, color: true },
          with: {
            localizations: {
              where: (l) => eq(l.locale, locale),
              columns: { title: true, description: true },
            },
          },
        },
      },
    });
  }

  /** How large the catalog is in `locale`, the same for every learner: `CatalogCountsService` caches it. */
  async totals(locale: string): Promise<CountRow[]> {
    const { rows } = await this.db.execute<CountRow>(this.countsSql(locale));
    return rows;
  }

  /** The learner's share of `totals`, read from their known Words only; a grain with none has no row. */
  async learned(locale: string, userId: string): Promise<CountRow[]> {
    const { rows } = await this.db.execute<CountRow>(this.countsSql(locale, userId));
    return rows;
  }

  /**
   * Distinct shared Words and Meanings with a live publication in `locale`, per collection, topic, level and level × topic,
   * in one pass. A Word's level in a collection is that of the Meaning Daily would teach first (most central tier,
   * then lowest level). With `userId` only the Words they know are read, a Word being known once any of its Meanings is
   * learned, as R counts Words (`remainingNewWordsSql`); each known Word keeps all its Meanings, so its level is the same.
   */
  private countsSql(locale: string, userId?: string) {
    return sql`
      WITH cm AS (
        SELECT t.collection_id, tm.topic_id, tm.meaning_id, wt.word_id, m.cefr_level,
          ${tierRankSql(sql`m.sense_tier`)} AS tier_rank, tm.curated_rank,
          ${userId ? sql`ump.learned_at` : sql`NULL::timestamptz`} AS learned_at
        FROM topics t
        JOIN collections c ON c.id = t.collection_id AND c.status = ${CONTENT_STATUS.PUBLISHED}
        JOIN topic_meanings tm ON tm.topic_id = t.id
        JOIN meanings m ON m.id = tm.meaning_id AND m.owner_user_id IS NULL
        JOIN word_types wt ON wt.id = m.type_id
        JOIN active_meaning_publications a ON a.meaning_id = tm.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
        ${userId ? sql`JOIN (${knownWordsSql(userId)}) k ON k.word_id = wt.word_id
        LEFT JOIN user_meaning_progress ump ON ump.user_id = ${userId}::uuid AND ump.meaning_id = tm.meaning_id` : sql``}
        WHERE t.status = ${CONTENT_STATUS.PUBLISHED} AND t.owner_user_id IS NULL
      ), wl AS (
        SELECT DISTINCT ON (collection_id, word_id) collection_id, word_id, cefr_level AS level
        FROM cm
        ORDER BY collection_id, word_id, tier_rank, array_position(${CEFR_ARRAY}, cefr_level) NULLS LAST, curated_rank, meaning_id
      )
      SELECT
        CASE GROUPING(cm.topic_id, wl.level)
          WHEN 0 THEN ${COUNT_GRAIN.CELL}::text WHEN 1 THEN ${COUNT_GRAIN.TOPIC}::text
          WHEN 2 THEN ${COUNT_GRAIN.LEVEL}::text ELSE ${COUNT_GRAIN.COLLECTION}::text END AS grain,
        cm.collection_id::text AS "collectionId", cm.topic_id::text AS "topicId", wl.level,
        count(DISTINCT cm.word_id)::int AS "totalWords",
        ${userId ? sql`count(DISTINCT cm.word_id)::int` : sql`0`} AS "learnedWords",
        count(DISTINCT cm.meaning_id)::int AS "totalMeanings",
        (count(DISTINCT cm.meaning_id) FILTER (WHERE cm.learned_at IS NOT NULL))::int AS "learnedMeanings",
        max(cm.learned_at)::text AS "lastLearnedAt"
      FROM cm
      JOIN wl ON wl.collection_id = cm.collection_id AND wl.word_id = cm.word_id
      GROUP BY GROUPING SETS ((cm.collection_id), (cm.collection_id, cm.topic_id), (cm.collection_id, wl.level), (cm.collection_id, cm.topic_id, wl.level))`;
  }

  /** Distinct Words of some topics of one published collection, for the onboarding total when the learner picks only some. */
  async wordCount(collectionId: string, topicIds: string[], locale: string) {
    const ids = sql.join(topicIds.map((id) => sql`${id}::uuid`), sql`, `);
    const { rows: [row] } = await this.db.execute<{ totalWords: number }>(sql`
      SELECT count(DISTINCT wt.word_id)::int AS "totalWords"
      FROM topics t
      JOIN collections c ON c.id = t.collection_id AND c.status = ${CONTENT_STATUS.PUBLISHED}
      JOIN topic_meanings tm ON tm.topic_id = t.id
      JOIN meanings m ON m.id = tm.meaning_id AND m.owner_user_id IS NULL
      JOIN word_types wt ON wt.id = m.type_id
      JOIN active_meaning_publications a ON a.meaning_id = tm.meaning_id AND a.locale = ${locale} AND a.recalled_at IS NULL
      WHERE t.collection_id = ${collectionId}::uuid AND t.id IN (${ids})
        AND t.status = ${CONTENT_STATUS.PUBLISHED} AND t.owner_user_id IS NULL`);
    return row.totalWords;
  }
}
