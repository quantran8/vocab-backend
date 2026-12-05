import { sql } from 'drizzle-orm';
import { SESSION_MODE, SESSION_STATUS } from '../../../common/constants/domain';

/**
 * The sessions that count as studying, for a statement with a one-row `cfg(tz)` CTE. The journey's active days
 * and the puzzle's study days both use it, so they cannot disagree.
 */
export const studySessionsFrom = (userId: string, now: Date) => sql`
  FROM cfg, learning_sessions s
  WHERE s.user_id = ${userId}::uuid AND s.status = ${SESSION_STATUS.COMMITTED}
    AND s.mode <> ${SESSION_MODE.CHECKPOINT_CHALLENGE} AND s.committed_at <= ${now}::timestamptz`;

/** The learner's local calendar day of a session from `studySessionsFrom`. */
export const studyDay = sql`(s.committed_at AT TIME ZONE cfg.tz)::date`;
