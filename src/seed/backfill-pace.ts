import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { MemorySignal, SESSION_MODE, SESSION_STATUS } from '../common/constants/domain';
import { POLICY } from '../config/policy';
import { AppModule } from '../app.module';
import { DB, Db, toDate } from '../db/db';
import { addSample, EMPTY_PACE, paceSample, type PaceSums } from '../modules/review-load/domain/pace';
import { newWordCostSql } from '../modules/review-load/repositories/pace.sql';

type Row = {
  userId: string; issuedAt: string; committedAt: string; learnSteps: number;
  tasks: { phase: string; template: string; elapsedMs: (number | null)[] }[];
  reviewed: MemorySignal[];
};

/** Usage: pnpm db:backfill-pace. Replays every committed Daily through paceSample (docs/adaptive-pacing.md §6); load_factor is kept. */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const db = app.get<Db>(DB);
  const now = new Date();
  // Per task only its phase, template and elapsed times, so a row stays small without paging.
  const { rows } = await db.execute<Row>(sql`
    SELECT s.user_id AS "userId", s.issued_at AS "issuedAt", s.committed_at AS "committedAt",
      COALESCE(jsonb_array_length(s.plan->'learnSteps'), 0) AS "learnSteps",
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('phase', t->>'phase', 'template', t->>'template',
          'elapsedMs', (SELECT jsonb_agg(ev->'elapsedMs') FROM jsonb_array_elements(e->'events') ev)))
        FROM jsonb_array_elements(s.raw_events) e
        JOIN jsonb_array_elements(s.plan->'tasks') t ON t->>'id' = e->>'taskId'), '[]'::jsonb) AS tasks,
      ARRAY(
        SELECT o.signal FROM memory_observations o
        JOIN user_meaning_progress p ON p.user_id = o.user_id AND p.meaning_id = o.meaning_id
        WHERE o.session_id = s.id AND p.learned_session_id IS DISTINCT FROM s.id) AS reviewed
    FROM learning_sessions s
    WHERE s.mode = ${SESSION_MODE.DAILY} AND s.status = ${SESSION_STATUS.COMMITTED}
    ORDER BY s.user_id, s.issued_at, s.id`);
  const paces = new Map<string, PaceSums>();
  for (const row of rows) {
    const sample = paceSample({
      tasks: row.tasks.map((t) => ({ ...t, elapsedMs: t.elapsedMs.map((ms) => ms ?? undefined) })),
      learnSteps: row.learnSteps,
      issuedAt: toDate(row.issuedAt),
      committedAt: toDate(row.committedAt),
      reviewed: row.reviewed,
    });
    paces.set(row.userId, addSample(paces.get(row.userId) ?? EMPTY_PACE, sample));
  }

  if (paces.size > 0) {
    const data = JSON.stringify([...paces].map(([userId, p]) => ({
      user_id: userId, review_ms: p.reviewMs, review_count: p.reviewCount, new_ms: p.newMs, new_count: p.newCount,
      recall_hits: p.recallHits, recall_attempts: p.recallAttempts,
    })));
    await db.execute(sql`
      WITH cost AS (${newWordCostSql(now)})
      INSERT INTO user_learning_pace (user_id, review_ms, review_count, new_ms, new_count, recall_hits, recall_attempts,
        reviews_per_new_word, new_words_measured, policy_version, updated_at)
      SELECT x.user_id, x.review_ms, x.review_count, x.new_ms, x.new_count, x.recall_hits, x.recall_attempts,
        c.cost, COALESCE(c.words, 0), ${POLICY.pace.version}, ${now}::timestamptz
      FROM jsonb_to_recordset(${data}::jsonb) AS x(
        user_id uuid, review_ms float8, review_count float8, new_ms float8, new_count float8, recall_hits float8, recall_attempts float8)
      LEFT JOIN cost c ON c.user_id = x.user_id
      ON CONFLICT (user_id) DO UPDATE SET
        review_ms = EXCLUDED.review_ms, review_count = EXCLUDED.review_count,
        new_ms = EXCLUDED.new_ms, new_count = EXCLUDED.new_count,
        recall_hits = EXCLUDED.recall_hits, recall_attempts = EXCLUDED.recall_attempts,
        reviews_per_new_word = EXCLUDED.reviews_per_new_word, new_words_measured = EXCLUDED.new_words_measured,
        policy_version = EXCLUDED.policy_version, updated_at = EXCLUDED.updated_at`);
  }
  await app.close();
  console.error(`Replayed ${rows.length} Daily sessions into ${paces.size} pace rows`);
}

void main();
