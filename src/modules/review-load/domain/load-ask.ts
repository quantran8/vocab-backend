import { LOAD_ASK_REASON, type LoadAskReason } from '../../../common/constants/domain';
import { MS_PER_DAY, MS_PER_SECOND } from '../../../common/constants/time';
import { POLICY } from '../../../config/policy';

const A = POLICY.pace.loadAsk;
const { factor, slackSeconds } = POLICY.pace.plausibleWall;

/** An earlier Daily of the learner, newest first. */
export interface LoadAskHistory {
  /** The length it was planned with; null in fixed mode or before lengths were recorded. */
  minutes: number | null;
  committed: boolean;
  /** A review the app follows with new words: the pair is one Daily. */
  chains: boolean;
  askedAt: Date | null;
  answered: boolean;
  committedAt: Date | null;
}

export interface LoadAskInput {
  minutes: number;
  loadFactor: number;
  /** This Daily's length, the chained review included. */
  elapsedMs: number;
  now: Date;
  history: LoadAskHistory[];
}

/** Whether this Daily's results ask how heavy it felt, and why (docs/adaptive-pacing.md §4). Null: don't ask. */
export function loadAskReason(input: LoadAskInput): LoadAskReason | null {
  const { minutes, loadFactor, elapsedMs, now } = input;
  // A chained review and the new words after it are one Daily.
  const dailies = input.history.filter((h) => !(h.committed && h.chains));
  const committed = dailies.filter((h) => h.committed);
  const sameLength = committed.findIndex((h) => h.minutes !== minutes);
  const atLength = committed.slice(0, sameLength === -1 ? committed.length : sameLength);

  const lastTouched = committed.findIndex((h) => h.askedAt !== null || h.answered);
  const sinceAsked = lastTouched === -1 ? Infinity : lastTouched + 1;
  const lastAskAt = Math.max(...input.history.map((h) => Math.max(
    h.askedAt?.getTime() ?? -Infinity, h.answered ? (h.committedAt?.getTime() ?? -Infinity) : -Infinity)));
  const coolingDown = now.getTime() - lastAskAt < A.cooldownDays * MS_PER_DAY;

  let skips = 0;
  for (const h of atLength) {
    if (h.answered) break;
    if (h.askedAt) skips += 1;
  }
  if (coolingDown || skips >= A.maxSkips) return null;

  if (dailies[0] && !dailies[0].committed) return LOAD_ASK_REASON.ABANDONED;
  if (elapsedMs > minutes * 60 * MS_PER_SECOND * A.overrunFactor) return LOAD_ASK_REASON.OVERRUN;
  if (loadFactor < 1 && sinceAsked >= A.shortenedRecheckDailies) return LOAD_ASK_REASON.SHORTENED;
  if ((A.calibrationDailies as readonly number[]).includes(atLength.length + 1)) return LOAD_ASK_REASON.CALIBRATION;
  return null;
}

/** Wall time when it is plausible (the plan may be fetched long before the learner starts), else task time. */
export function sessionElapsedMs(wallMs: number, taskMs: number): number {
  return wallMs <= factor * taskMs + slackSeconds * MS_PER_SECOND ? wallMs : taskMs;
}
