import { CEFR_LEVELS, CefrLevel, PUZZLE_KIND, PUZZLE_STAGE, PuzzleKind, PuzzleStage } from '../../../common/constants/domain';
import { normalizeKey } from '../../challenge/domain/chapter-content';
import { hashHex, seededOrder } from '../../challenge/domain/match-madness';
import { PairPicker } from './pairing';
import { PuzzlePlan, PuzzleSet, WagerContext } from './puzzle-plan';
import { applyFixes, combinableGroups, combineMisspellings, isVowelSwap, Misspelling } from './spelling';

/** stressedIndex: stressed syllable of the word's syllables as this meaning's IPA says it; null for one syllable or no data. */
export interface PoolMeaning {
  meaningId: string; gloss: string; partOfSpeech: string; cefr: string; ipa: string; audioUrl: string | null; stressedIndex: number | null;
  /** First published example; null when the Meaning has none. */
  example: WagerContext | null;
}
/** One learned Word with its learned Meanings and what this game asked about it before. */
export interface PoolWord {
  wordId: string;
  lemma: string;
  learnedAt: string;
  syllables: string[] | null;
  /** The word's meanings (all of them, not only the learned ones) stress different syllables: record, impact. */
  stressVaries: boolean;
  misspellings: Misspelling[];
  meanings: PoolMeaning[];
  history: Partial<Record<PuzzleKind, { turn: number; missed: boolean; misspellingId: string | null }>>;
}

export interface SetRules {
  questions: { match: number; stress: number; spelling: number; maxVowelSwaps: number };
  wager: { minSyllables: number; minLetters: number; errorWeights: Readonly<Record<number, number>> };
}

/**
 * stressMeaning: the meaning a stress question about this word uses; its stressedIndex is copied up for the stage rules.
 * wagerMeaning: the same for the wager, which also needs an example to hint at the meaning when the stress varies.
 */
type Ranked = PoolWord & {
  key: string; recent: boolean; everMissed: boolean; learnedMs: number; hash: string;
  stressMeaning: PoolMeaning | null; stressedIndex: number | null; wagerMeaning: PoolMeaning | null;
};
type Meaning = PoolMeaning & { key: string; glossKey: string; word: Ranked };
interface SpellingPick { word: Ranked; misspelling: Misspelling }

/** Same word ending as far as a stress trick goes: every "-ation" word is stressed on the "a". */
const tail = (lemma: string) => lemma.slice(-4).toLowerCase();
const isStressable = (w: Ranked) => w.syllables !== null && w.stressMeaning !== null;
/** The wager leaves the first syllable whole: with two or three mistakes, the start is what lets a player recognise the word. */
const wagerMisspellings = (w: Ranked) => w.misspellings.filter((m) => m.wrongIndex >= w.syllables![0].length);

/** All orders of the stages; the turn number walks through them. */
const STAGE_ORDERS: PuzzleStage[][] = [
  [PUZZLE_STAGE.MATCH, PUZZLE_STAGE.STRESS, PUZZLE_STAGE.SPELLING],
  [PUZZLE_STAGE.STRESS, PUZZLE_STAGE.SPELLING, PUZZLE_STAGE.MATCH],
  [PUZZLE_STAGE.SPELLING, PUZZLE_STAGE.MATCH, PUZZLE_STAGE.STRESS],
  [PUZZLE_STAGE.MATCH, PUZZLE_STAGE.SPELLING, PUZZLE_STAGE.STRESS],
  [PUZZLE_STAGE.SPELLING, PUZZLE_STAGE.STRESS, PUZZLE_STAGE.MATCH],
  [PUZZLE_STAGE.STRESS, PUZZLE_STAGE.MATCH, PUZZLE_STAGE.SPELLING],
];
/** The other two stages show the word spelled right, so spelling must come before them when words repeat. */
const REPEATING_ORDER: PuzzleStage[] = [PUZZLE_STAGE.SPELLING, PUZZLE_STAGE.STRESS, PUZZLE_STAGE.MATCH];

const seededPick = <T>(seed: string, label: string, items: readonly T[], key: (item: T) => string) => seededOrder(seed, label, items, key)[0];
const LOOKALIKES = ['aeiouy', 'ckqsxz', 'bpdt', 'mn', 'fvwh', 'gjk', 'lr'];

/**
 * Every question offers four letters, then delete (''), whatever its error. If only an extra letter offered delete, seeing it
 * would give the answer away; and delete is rarely right, so the letters alone must keep a guess at one in four. The data has
 * the fix and two decoys (an extra letter: two decoys), so the rest are letters that look or sound like the wrong one. They are
 * never right: the fix is the only letter that spells the word at that place, and an extra letter leaves the word a letter too
 * long whatever replaces it.
 */
export function fixLetters(m: Misspelling): string[] {
  const wrong = m.shown[m.wrongIndex];
  const letters = [...new Set([m.correctFix, ...m.decoys].filter((f) => f !== '' && f !== wrong))];
  const group = LOOKALIKES.find((g) => g.includes(wrong)) ?? '';
  for (const f of [...group, ...'eaiostnrl']) {
    if (letters.length >= 4) break;
    if (f !== wrong && !letters.includes(f)) letters.push(f);
  }
  return letters.slice(0, 4);
}

function rankPool(pool: PoolWord[], seed: string, turnNumber: number): Ranked[] {
  return pool.map((w) => {
    const asked = Object.values(w.history);
    // Nouns and verbs may stress differently (impact): the question asks how one meaning is said.
    const stressable = w.meanings.filter((m) => m.stressedIndex !== null);
    const stressMeaning = seededPick(seed, `stress|${w.wordId}`, stressable, (m) => m.meaningId) ?? null;
    return {
      ...w,
      stressMeaning,
      wagerMeaning: seededPick(seed, `wager|${w.wordId}`, w.stressVaries ? stressable.filter((m) => m.example !== null) : stressable, (m) => m.meaningId) ?? null,
      stressedIndex: stressMeaning?.stressedIndex ?? null,
      key: normalizeKey(w.lemma),
      misspellings: w.misspellings.filter((m) => applyFixes(m.shown, [m]) === w.lemma),
      recent: asked.some((h) => h.turn === turnNumber - 1),
      everMissed: asked.some((h) => h.missed),
      learnedMs: Date.parse(w.learnedAt),
      hash: hashHex(seed, 'word', w.wordId),
    };
  });
}

/** The question set of a turn, or null when the pool cannot fill the match board. Same seed and pool, same set. */
export function composeSet(
  pool: PoolWord[],
  input: { seed: string; turnNumber: number; offerWager: boolean; lastWagerLemma: string | null },
  rules: SetRules,
): PuzzleSet | null {
  const { seed } = input;
  const { questions } = rules;
  const words = rankPool(pool, seed, input.turnNumber);
  const used = new Set<string>();

  /** The best word by the priorities of docs/daily-challenge.md §5, skipping words already in the stage. */
  const next = (kind: PuzzleKind, candidates: Ranked[], stage: Ranked[]) => {
    const taken = new Set(stage.map((w) => w.key));
    const wantsMissed = !stage.some((w) => w.everMissed);
    const rank = (w: Ranked) => [
      used.has(w.key) ? 1 : 0, w.recent ? 1 : 0, wantsMissed && w.everMissed ? 0 : 1, w.history[kind]?.turn ?? 0, -w.learnedMs,
    ];
    const before = (a: Ranked, b: Ranked) => {
      const [ra, rb] = [rank(a), rank(b)];
      const at = ra.findIndex((value, i) => value !== rb[i]);
      return at < 0 ? a.hash < b.hash : ra[at] < rb[at];
    };
    return candidates.reduce<Ranked | null>((best, w) => (taken.has(w.key) || (best && !before(w, best)) ? best : w), null);
  };

  const pickStress = () => {
    const eligible = words.filter(isStressable);
    const picked: Ranked[] = [];
    while (picked.length < questions.stress) {
      const isLast = picked.length === questions.stress - 1;
      const sameSpot = isLast && picked.length > 1 && picked.every((w) => w.stressedIndex === picked[0].stressedIndex);
      const other = sameSpot
        ? next(PUZZLE_KIND.STRESS, eligible.filter((w) => w.stressedIndex !== picked[0].stressedIndex && !used.has(w.key) && !w.recent), picked)
        : null;
      const word = other ?? next(PUZZLE_KIND.STRESS, eligible, picked);
      if (!word) break;
      picked.push(word);
    }
    return picked;
  };

  /** Another mistake than last time when the word has one. */
  const pickMisspelling = (word: Ranked, options = word.misspellings) => {
    const fresh = options.filter((m) => m.id !== word.history.spelling?.misspellingId);
    return seededPick(seed, 'misspelling', fresh.length > 0 ? fresh : options, (m) => m.id);
  };
  const otherKinds = (word: Ranked) => word.misspellings.filter((m) => !isVowelSwap(m));

  const pickSpelling = () => {
    const eligible = words.filter((w) => w.misspellings.length > 0);
    const picked: SpellingPick[] = [];
    while (picked.length < questions.spelling) {
      const stage = picked.map((p) => p.word);
      let word = next(PUZZLE_KIND.SPELLING, eligible, stage);
      if (!word) break;
      let options = word.misspellings;
      if (picked.filter((p) => isVowelSwap(p.misspelling)).length >= questions.maxVowelSwaps) {
        // Enough vowel swaps: another mistake of this word, else of one already picked, else another word.
        const swappable = picked.find((p) => isVowelSwap(p.misspelling) && otherKinds(p.word).length > 0);
        if (otherKinds(word).length > 0) options = otherKinds(word);
        else if (swappable) swappable.misspelling = pickMisspelling(swappable.word, otherKinds(swappable.word));
        else {
          word = next(PUZZLE_KIND.SPELLING, eligible.filter((w) => otherKinds(w).length > 0), stage) ?? word;
          options = otherKinds(word).length > 0 ? otherKinds(word) : word.misspellings;
        }
      }
      picked.push({ word, misspelling: pickMisspelling(word, options) });
    }
    return picked;
  };

  // The stage with fewer eligible words chooses first, or the other one would take them.
  let stress: Ranked[];
  let spelling: SpellingPick[];
  const use = (picked: Ranked[]) => picked.forEach((w) => used.add(w.key));
  if (words.filter(isStressable).length < words.filter((w) => w.misspellings.length > 0).length) {
    stress = pickStress();
    use(stress);
    spelling = pickSpelling();
    use(spelling.map((p) => p.word));
  } else {
    spelling = pickSpelling();
    use(spelling.map((p) => p.word));
    stress = pickStress();
    use(stress);
  }

  const maxErrors = Math.max(...Object.keys(rules.wager.errorWeights).map(Number));
  const wagerWords = input.offerWager
    ? words.filter((w) => isStressable(w) && w.wagerMeaning !== null && w.syllables!.length >= rules.wager.minSyllables && w.lemma.length >= rules.wager.minLetters
      && !used.has(w.key) && (input.lastWagerLemma === null || tail(w.lemma) !== tail(input.lastWagerLemma))
      && combinableGroups(w.lemma, wagerMisspellings(w), 2).has(2))
    : [];
  let wager = next(PUZZLE_KIND.WAGER, wagerWords, []);

  const meaningsOf = (w: Ranked): Meaning[] => seededOrder(seed, 'meaning', w.meanings, (m) => m.meaningId)
    .map((m) => ({ ...m, key: w.key, glossKey: normalizeKey(m.gloss), word: w }))
    .filter((m) => m.glossKey !== '');
  const meaningsByWord = Map.groupBy(words.flatMap(meaningsOf), (m) => m.key);
  const pickMatch = (avoid: string | null) => {
    const picker = new PairPicker(meaningsByWord);
    const stage: Ranked[] = [];
    let candidates = words.filter((w) => w.key !== avoid);
    while (stage.length < questions.match) {
      const word = next(PUZZLE_KIND.MATCH, candidates, stage);
      if (!word) break;
      if (picker.add(word.key)) stage.push(word);
      else candidates = candidates.filter((w) => w.key !== word.key);
    }
    return picker.pairs;
  };
  const repeats = (pairs: Meaning[]) => {
    const keys = [...stress, ...spelling.map((p) => p.word), ...pairs.map((p) => p.word)].map((w) => w.key);
    return new Set(keys).size < keys.length;
  };
  let match = pickMatch(wager?.key ?? null);
  if (wager && (match.length < questions.match || repeats(match))) {
    match = pickMatch(null);
    if (match.some((m) => m.key === wager!.key)) wager = null;
  }
  if (match.length < questions.match) return null;

  const isRepeating = repeats(match);
  const order = isRepeating ? REPEATING_ORDER : STAGE_ORDERS[(input.turnNumber - 1) % STAGE_ORDERS.length];
  const counts = { [PUZZLE_STAGE.MATCH]: match.length, [PUZZLE_STAGE.STRESS]: stress.length, [PUZZLE_STAGE.SPELLING]: spelling.length };
  const asked = [...stress, ...spelling.map((p) => p.word), ...match.map((m) => m.word), ...(wager ? [wager] : [])];

  let lastId = 0;
  const base = (word: Ranked, meaning: PoolMeaning) => {
    lastId += 1;
    return { id: `q${lastId}`, wordId: word.wordId, meaningId: meaning.meaningId, word: word.lemma, audioUrl: meaning.audioUrl };
  };
  const easiestFirst = <T extends { word: Ranked; meaning: PoolMeaning }>(items: T[]) => {
    const level = (item: T) => CEFR_LEVELS.indexOf(item.meaning.cefr as CefrLevel);
    return items.toSorted((a, b) => level(a) - level(b) || a.word.lemma.length - b.word.lemma.length);
  };
  const withMeaning = <T extends { word: Ranked }>(item: T) => ({ ...item, meaning: meaningsOf(item.word)[0] ?? item.word.meanings[0] });
  const orderFixes = (m: Misspelling) => [...seededOrder(seed, `fixes|${m.id}`, fixLetters(m), (f) => f), ''];
  const stressPart = (word: Ranked, meaning: PoolMeaning) => ({ ipa: meaning.ipa, syllables: word.syllables!, stressedIndex: meaning.stressedIndex! });

  const wagerQuestion = (word: Ranked) => {
    const groups = combinableGroups(word.lemma, wagerMisspellings(word), maxErrors);
    const size = Math.min(rollErrorCount(seed, rules.wager.errorWeights), Math.max(...groups.keys()));
    const group = seededPick(seed, 'wager', groups.get(size)!, (g) => g.map((m) => m.id).join());
    const { shown, errors } = combineMisspellings(word.lemma, group)!;
    const meaning = word.wagerMeaning!;
    return {
      ...base(word, meaning), ...stressPart(word, meaning), context: word.stressVaries ? meaning.example! : null, shown, lockedLetters: word.syllables![0].length,
      errors: errors.map((e) => ({ wrongIndex: e.wrongIndex, fixes: orderFixes(e.source), correctFix: e.correctFix })),
    };
  };

  return {
    order: order.filter((stage) => counts[stage] > 0),
    match: easiestFirst(match.map((m) => ({ word: m.word, meaning: m }))).map(({ word, meaning }) => ({ ...base(word, meaning), meaning: meaning.gloss })),
    stress: easiestFirst(stress.map((word) => ({ word, meaning: word.stressMeaning! }))).map(({ word, meaning }) => ({
      // Which meaning is asked matters only when the meanings stress differently.
      ...base(word, meaning), meaning: word.stressVaries ? meaning.gloss : null, partOfSpeech: word.stressVaries ? meaning.partOfSpeech : null,
      ...stressPart(word, meaning),
    })),
    spelling: easiestFirst(spelling.map(withMeaning)).map(({ word, meaning, misspelling: m }) => ({
      ...base(word, meaning), meaning: meaning.gloss, misspellingId: m.id, shown: m.shown, wrongIndex: m.wrongIndex, fixes: orderFixes(m), correctFix: m.correctFix,
    })),
    wager: wager && wagerQuestion(wager),
    notice: {
      repeatsWords: isRepeating || asked.some((w) => w.recent),
      isShort: stress.length < questions.stress || spelling.length < questions.spelling || (input.offerWager && !wager),
    },
  };
}

function rollErrorCount(seed: string, weights: Readonly<Record<number, number>>) {
  const entries = Object.entries(weights).map(([count, weight]) => ({ count: Number(count), weight }));
  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  let roll = (Number.parseInt(hashHex(seed, 'error-count').slice(0, 8), 16) / 2 ** 32) * total;
  for (const e of entries) {
    if (roll < e.weight) return e.count;
    roll -= e.weight;
  }
  return entries[entries.length - 1].count;
}

/** A seeded order that differs from the given one whenever there are two items to move. */
function reshuffle<T>(seed: string, label: string, items: readonly T[], key: (item: T) => string): T[] {
  const shuffled = seededOrder(seed, label, items, key);
  return shuffled.every((item, i) => item === items[i]) ? [...shuffled.slice(1), ...shuffled.slice(0, 1)] : shuffled;
}

/** The replay of a lost turn: the same questions in another order, without the wager. Stage order stays. */
export function replaySetOrder(plan: PuzzlePlan, seed: string): PuzzlePlan {
  const fixes = (id: string, list: string[]) => [...reshuffle(seed, `fixes|${id}`, list.filter((f) => f !== ''), (f) => f), ...list.filter((f) => f === '')];
  return {
    ...plan,
    seed,
    match: reshuffle(seed, PUZZLE_STAGE.MATCH, plan.match, (q) => q.id),
    stress: reshuffle(seed, PUZZLE_STAGE.STRESS, plan.stress, (q) => q.id),
    spelling: reshuffle(seed, PUZZLE_STAGE.SPELLING, plan.spelling, (q) => q.id).map((q) => ({ ...q, fixes: fixes(q.id, q.fixes) })),
    wager: null,
  };
}
