import { PuzzleKind, PuzzleStage } from '../../../common/constants/domain';

interface QuestionBase { id: string; wordId: string; meaningId: string; word: string; audioUrl: string | null }
export interface MatchQuestion extends QuestionBase { meaning: string }
/**
 * meaning and partOfSpeech name the Meaning asked about (impact is ˈim·pact as a noun, im·ˈpact as a verb); null when every
 * meaning of the word stresses the same syllable, since then naming one only adds text.
 */
export interface StressQuestion extends QuestionBase { meaning: string | null; partOfSpeech: string | null; ipa: string; syllables: string[]; stressedIndex: number }
export interface SpellingError { wrongIndex: number; fixes: string[]; correctFix: string }
export interface SpellingQuestion extends QuestionBase, SpellingError { meaning: string; misspellingId: string; shown: string }
/**
 * A sentence using the word in the asked Meaning, shown only on the wager's stress step (after the spelling, which it would
 * give away) with text[start, end) marked.
 */
export interface WagerContext { text: string; start: number; end: number }
/**
 * Names its Meaning only through `context`, for the learner to work out; `context` is null when every meaning of the word
 * stresses the same syllable. Every `wrongIndex` counts on the original `shown`, whatever was fixed before. The first
 * `lockedLetters` letters (the first syllable) are always right and cannot be changed; absent in plans frozen before the
 * rule, where it is 0.
 */
export interface WagerQuestion extends Omit<StressQuestion, 'meaning' | 'partOfSpeech'> {
  context: WagerContext | null; shown: string; errors: SpellingError[]; lockedLetters?: number;
}

export interface PuzzleSet {
  /** Stages with at least one question, in playing order. */
  order: PuzzleStage[];
  match: MatchQuestion[];
  stress: StressQuestion[];
  spelling: SpellingQuestion[];
  wager: WagerQuestion | null;
  notice: { repeatsWords: boolean; isShort: boolean };
}

/** Frozen per attempt. */
export interface PuzzlePlan extends PuzzleSet {
  seed: string;
  explanationLocale: string;
  rules: { hearts: number; visiblePairs: number; heardFirst: number };
  /** Both 0 when the turn has no piece to win. */
  reward: { pieces: number; wagerPieces: number };
  /** A replay starts at the stage the first try ran out of hearts in; the stages before it stay cleared. */
  startStage?: PuzzleStage;
}

/** What happened to one word in one kind of question. */
export interface AskedWord { wordId: string; kind: PuzzleKind; missed: boolean; misspellingId: string | null }

/** What the client may see of a plan: word, meaning and misspelling ids stay on the server. */
export function planView(plan: PuzzlePlan) {
  const strip = <Q extends QuestionBase>({ wordId: _wordId, meaningId: _meaningId, ...question }: Q) => question;
  return {
    explanationLocale: plan.explanationLocale,
    rules: plan.rules,
    reward: plan.reward,
    order: plan.order,
    match: plan.match.map(strip),
    stress: plan.stress.map(strip),
    spelling: plan.spelling.map(({ misspellingId: _misspellingId, ...question }) => strip(question)),
    wager: plan.wager && strip(plan.wager),
    notice: plan.notice,
    ...(plan.startStage && { startSegment: plan.startStage }),
  };
}
