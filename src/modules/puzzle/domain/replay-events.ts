import { PUZZLE_EVENT_TYPE, PUZZLE_KIND, PUZZLE_OUTCOME, PUZZLE_STAGE, PuzzleKind, PuzzleOutcome, PuzzleStage } from '../../../common/constants/domain';
import { AskedWord, PuzzlePlan } from './puzzle-plan';
import { hitsMistake } from './spelling';

const TYPE = PUZZLE_EVENT_TYPE;
export type PuzzleEvent = { seq: number } & (
  | { type: typeof TYPE.MATCH; wordQuestionId: string; meaningQuestionId: string }
  | { type: typeof TYPE.STRESS; questionId: string; syllableIndex: number }
  | { type: typeof TYPE.SPELLING; questionId: string; letterIndex: number; fix?: string }
  | { type: typeof TYPE.WAGER; accepted: boolean }
  | { type: typeof TYPE.WAGER_LETTER; letterIndex: number; fix?: string }
  | { type: typeof TYPE.WAGER_WORD_DONE }
  | { type: typeof TYPE.WAGER_STRESS; syllableIndex: number }
);

/** `lostStage`: where the hearts ran out, so a replay starts there. */
export interface PuzzleResult { outcome: PuzzleOutcome; heartsLeft: number; pieces: number; asked: AskedWord[]; lostStage: PuzzleStage | null }
export type PuzzleReplay = { ok: true; result: PuzzleResult } | { ok: false; reason: string };

class InvalidEvents extends Error {}
const refuse = (reason: string): never => { throw new InvalidEvents(reason); };

/** Grades a finished attempt against its frozen plan; the client never reports hearts, pieces or correctness. */
export function replayEvents(plan: PuzzlePlan, events: readonly PuzzleEvent[]): PuzzleReplay {
  try {
    return { ok: true, result: grade(plan, events) };
  } catch (error) {
    if (error instanceof InvalidEvents) return { ok: false, reason: error.message };
    throw error;
  }
}

function grade(plan: PuzzlePlan, events: readonly PuzzleEvent[]): PuzzleResult {
  events.forEach((e, i) => { if (e.seq !== i + 1) refuse(`seq ${e.seq} out of order`); });
  const asked = new Map<string, AskedWord>();
  let hearts = plan.rules.hearts;
  let at = 0;

  const take = <T extends PuzzleEvent['type']>(...types: T[]) => {
    const event = events[at] ?? refuse('the attempt is not over');
    if (!(types as string[]).includes(event.type)) refuse(`seq ${event.seq} must be ${types.join(' or ')}`);
    at += 1;
    return event as Extract<PuzzleEvent, { type: T }>;
  };
  const record = (kind: PuzzleKind, wordId: string, correct: boolean, misspellingId: string | null = null) => {
    const key = `${kind}|${wordId}`;
    asked.set(key, { wordId, kind, missed: !correct || (asked.get(key)?.missed ?? false), misspellingId });
    if (!correct && kind !== PUZZLE_KIND.WAGER) hearts -= 1;
  };
  const finish = (outcome: PuzzleOutcome, lostStage: PuzzleStage | null = null): PuzzleResult => {
    if (at < events.length) refuse(`seq ${events[at].seq} after the end`);
    const pieces = outcome === PUZZLE_OUTCOME.CLEARED ? plan.reward.pieces : outcome === PUZZLE_OUTCOME.WAGER_WON ? plan.reward.wagerPieces : 0;
    return { outcome, heartsLeft: hearts, pieces, asked: [...asked.values()], lostStage };
  };
  const inRange = (seq: number, index: number, length: number) => { if (index >= length) refuse(`seq ${seq} index out of range`); };
  /** Whether the right letter got the right fix. A wrong letter ends the question before any fix is offered. */
  const fixed = (e: { seq: number; fix?: string }, error: { fixes: string[]; correctFix: string } | undefined) => {
    if (!error) {
      if (e.fix !== undefined) refuse(`seq ${e.seq} has a fix for a letter that is not wrong`);
      return false;
    }
    if (e.fix === undefined || !error.fixes.includes(e.fix)) refuse(`seq ${e.seq} must pick one of the fixes`);
    return e.fix === error.correctFix;
  };

  const playMatch = () => {
    const left = new Map(plan.match.map((q) => [q.id, q]));
    while (left.size > 0 && hearts > 0) {
      const e = take(TYPE.MATCH);
      const word = left.get(e.wordQuestionId) ?? refuse(`seq ${e.seq} uses a card that is not on the board`);
      if (!left.has(e.meaningQuestionId)) refuse(`seq ${e.seq} uses a card that is not on the board`);
      const correct = e.wordQuestionId === e.meaningQuestionId;
      record(PUZZLE_KIND.MATCH, word.wordId, correct);
      if (correct) left.delete(e.wordQuestionId);
    }
  };
  const playStress = () => {
    for (const q of plan.stress) {
      if (hearts === 0) return;
      const e = take(TYPE.STRESS);
      if (e.questionId !== q.id) refuse(`seq ${e.seq} must answer ${q.id}`);
      inRange(e.seq, e.syllableIndex, q.syllables.length);
      record(PUZZLE_KIND.STRESS, q.wordId, e.syllableIndex === q.stressedIndex);
    }
  };
  const playSpelling = () => {
    for (const q of plan.spelling) {
      if (hearts === 0) return;
      const e = take(TYPE.SPELLING);
      if (e.questionId !== q.id) refuse(`seq ${e.seq} must answer ${q.id}`);
      inRange(e.seq, e.letterIndex, q.shown.length);
      record(PUZZLE_KIND.SPELLING, q.wordId, fixed(e, hitsMistake(q.shown, q, e.letterIndex) ? q : undefined), q.misspellingId);
    }
  };
  const play = { [PUZZLE_STAGE.MATCH]: playMatch, [PUZZLE_STAGE.STRESS]: playStress, [PUZZLE_STAGE.SPELLING]: playSpelling };

  const start = plan.startStage ? plan.order.indexOf(plan.startStage) : 0;
  if (start < 0) refuse(`the plan starts at ${plan.startStage}, which it does not have`);
  for (const stage of plan.order.slice(start)) {
    play[stage]();
    if (hearts === 0) return finish(PUZZLE_OUTCOME.OUT_OF_HEARTS, stage);
  }

  const { wager } = plan;
  if (!wager || !take(TYPE.WAGER).accepted) return finish(PUZZLE_OUTCOME.CLEARED);

  const settle = (won: boolean) => {
    record(PUZZLE_KIND.WAGER, wager.wordId, won);
    return finish(won ? PUZZLE_OUTCOME.WAGER_WON : PUZZLE_OUTCOME.WAGER_LOST);
  };
  // Any letter can be replaced or deleted, a right one too, and put back (a deleted one too); nothing is judged until "the word is right".
  const letters = [...wager.shown];
  for (;;) {
    const e = take(TYPE.WAGER_LETTER, TYPE.WAGER_WORD_DONE);
    if (e.type === TYPE.WAGER_WORD_DONE) {
      if (letters.join('') !== wager.word) return settle(false);
      break;
    }
    inRange(e.seq, e.letterIndex, wager.shown.length);
    if (e.letterIndex < (wager.lockedLetters ?? 0)) refuse(`seq ${e.seq} changes the first syllable`);
    if (e.fix === undefined || !/^[a-z]?$/.test(e.fix)) refuse(`seq ${e.seq} must replace the letter with a-z or ''`);
    letters[e.letterIndex] = e.fix!;
  }
  const stress = take(TYPE.WAGER_STRESS);
  inRange(stress.seq, stress.syllableIndex, wager.syllables.length);
  return settle(stress.syllableIndex === wager.stressedIndex);
}
