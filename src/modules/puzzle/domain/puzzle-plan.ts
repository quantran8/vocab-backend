import { PuzzleKind, PuzzleStage } from '../../../common/constants/domain';

interface QuestionBase { id: string; wordId: string; meaningId: string; word: string; audioUrl: string | null }
export interface MatchQuestion extends QuestionBase { meaning: string }
export interface StressQuestion extends QuestionBase { ipa: string; syllables: string[]; stressedIndex: number }
export interface SpellingError { wrongIndex: number; fixes: string[]; correctFix: string }
export interface SpellingQuestion extends QuestionBase, SpellingError { meaning: string; misspellingId: string; shown: string }
/**
 * Every `wrongIndex` counts on the original `shown`, whatever was fixed before. The first `lockedLetters` letters (the
 * first syllable) are always right and cannot be changed; absent in plans frozen before the rule, where it is 0.
 */
export interface WagerQuestion extends StressQuestion { shown: string; errors: SpellingError[]; lockedLetters?: number }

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
  };
}
