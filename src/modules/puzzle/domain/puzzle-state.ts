import {
  PUZZLE_ATTEMPT_KIND, PUZZLE_ATTEMPT_STATUS, PUZZLE_OUTCOME, PUZZLE_STATE, PuzzleAttemptKind, PuzzleAttemptStatus, PuzzleOutcome, PuzzleStage, PuzzleState,
} from '../../../common/constants/domain';

/** `lostStage`: where an out-of-hearts attempt ended; null for older commits, whose replay starts at the beginning. */
export interface AttemptSummary { id: string; kind: PuzzleAttemptKind; status: PuzzleAttemptStatus; outcome: PuzzleOutcome | null; lostStage?: PuzzleStage | null }
/** The learner's latest turn; days are local `YYYY-MM-DD`. */
export interface TurnSummary {
  id: string; number: number; setId: string | null; openedOn: string; firstEndedOn: string | null; nextTurnDays: number | null; attempts: AttemptSummary[];
}

export interface PuzzleFacts {
  /** New turns and replays may be opened. */
  enabled: boolean;
  today: string;
  /** Latest day with a study session; null before the first one. */
  lastStudyDay: string | null;
  wordsNeeded: number;
  waitingPieces: number;
  turn: TurnSummary | null;
  /** Study days that count for the turn after `turn`, oldest first, at most the number it needs. */
  countedDays: string[];
}

export interface PuzzleStatus {
  state: PuzzleState;
  /** Null when nothing is being counted: before the first turn, during its first attempt, or while turned off. */
  studyDaysNeeded: number | null;
  studyTodayCounts: boolean;
  openAttempt: AttemptSummary | null;
  /** `opened_on` of the turn that can be opened now. */
  nextOpenedOn: string | null;
}

/** First matching row of the table in docs/daily-challenge.md §4. */
export function puzzleStatus(facts: PuzzleFacts): PuzzleStatus {
  const { turn, today, lastStudyDay } = facts;
  const openAttempt = turn?.attempts.find((a) => a.status === PUZZLE_ATTEMPT_STATUS.ISSUED) ?? null;
  const studyDaysNeeded = facts.enabled && turn?.nextTurnDays ? Math.max(0, turn.nextTurnDays - facts.countedDays.length) : null;
  const studyTodayCounts = !!studyDaysNeeded && lastStudyDay !== today && today > turn!.openedOn && today >= turn!.firstEndedOn!;

  const nextOpenedOn = turn ? (studyDaysNeeded === 0 ? facts.countedDays[turn.nextTurnDays! - 1] : null) : lastStudyDay;
  const canOpen = facts.enabled && !openAttempt && facts.wordsNeeded === 0 && nextOpenedOn !== null;
  const first = turn?.attempts.find((a) => a.kind === PUZZLE_ATTEMPT_KIND.FIRST);
  const canReplay = facts.enabled && turn?.setId != null && turn.attempts.length === 1 && first?.outcome === PUZZLE_OUTCOME.OUT_OF_HEARTS;

  const state = lastStudyDay === null || (!facts.enabled && !turn) ? PUZZLE_STATE.HIDDEN
    : facts.waitingPieces > 0 ? PUZZLE_STATE.PIECE
    : openAttempt || canOpen ? PUZZLE_STATE.READY
    : canReplay ? PUZZLE_STATE.REPLAY
    : facts.enabled && facts.wordsNeeded > 0 ? PUZZLE_STATE.LOCKED
    : PUZZLE_STATE.WAITING;
  return { state, studyDaysNeeded, studyTodayCounts, openAttempt, nextOpenedOn: canOpen ? nextOpenedOn : null };
}
