import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, sql, sum } from 'drizzle-orm';
import { newId } from '../../../common/ids';
import { DB, Db } from '../../../db/db';
import { speechAssessmentReceipts, speechUsage } from '../../../db/schema';
import { ServerEvaluation } from '../../practice-resolver/task.types';

export type RecordingTask = {
  template: string;
  serverEvaluation: ServerEvaluation;
  maxRetries: number | null;
  attemptsUsed: number;
  ownerId: string;
  status: string;
  expiresAt: string;
};

type Receipt = Required<Pick<typeof speechAssessmentReceipts.$inferInsert, 'sessionId' | 'taskId' | 'validity' | 'passed' | 'accuracyScore' | 'providerMeta' | 'expiresAt'>> & {
  assessedAt: Date;
};

@Injectable()
export class SpeechRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  async findTask(sessionId: string, taskId: string) {
    const { rows: [task] } = await this.db.execute<RecordingTask>(sql`
      SELECT t->>'template' AS template, t->'serverEvaluation' AS "serverEvaluation",
             (t->'clientPayload'->>'maxRetries')::int AS "maxRetries",
             (SELECT count(*)::int FROM speech_assessment_receipts r WHERE r.session_id = s.id AND r.task_id = ${taskId}::uuid) AS "attemptsUsed",
             s.user_id AS "ownerId", s.status, s.expires_at AS "expiresAt"
      FROM learning_sessions s, jsonb_array_elements(s.plan->'tasks') t
      WHERE s.id = ${sessionId}::uuid AND t->>'id' = ${taskId}::text`);
    return task;
  }

  async usedSeconds(userId: string, since: Date) {
    const [row] = await this.db.select({ total: sum(speechUsage.seconds).mapWith(Number) }).from(speechUsage)
      .where(and(eq(speechUsage.userId, userId), gte(speechUsage.usedAt, since)));
    return row?.total ?? 0;
  }

  /** The receipt and the seconds it used, in one statement. */
  async insertReceipt(r: Receipt, usage: { userId: string; seconds: number }) {
    const id = newId();
    await this.db.execute(sql`
      WITH usage AS (
        INSERT INTO speech_usage (id, user_id, seconds, used_at)
        VALUES (${newId()}::uuid, ${usage.userId}::uuid, ${usage.seconds}::int, ${r.assessedAt.toISOString()}::timestamptz)
      )
      INSERT INTO speech_assessment_receipts (id, session_id, task_id, validity, passed, accuracy_score, provider_meta, assessed_at, expires_at)
      VALUES (${id}::uuid, ${r.sessionId}::uuid, ${r.taskId}::uuid, ${r.validity}, ${r.passed}::boolean, ${r.accuracyScore}::numeric,
              ${JSON.stringify(r.providerMeta)}::jsonb, ${r.assessedAt.toISOString()}::timestamptz, ${r.expiresAt.toISOString()}::timestamptz)`);
    return id;
  }
}
