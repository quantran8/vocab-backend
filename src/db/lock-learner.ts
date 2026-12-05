import { sql } from 'drizzle-orm';
import { POLICY } from '../config/policy';
import { Tx } from './db';

/** Serialises one learner's writes; the timeout bounds every later statement of the transaction. */
export async function lockLearner(tx: Tx, userId: string) {
  await tx.execute(sql`
    SELECT set_config('statement_timeout', ${String(POLICY.session.commitTimeoutMs)}, true),
           (SELECT id FROM app_user WHERE id = ${userId}::uuid FOR UPDATE)`);
}
