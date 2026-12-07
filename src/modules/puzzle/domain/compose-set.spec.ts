import { POLICY } from '../../../config/policy';
import { composeSet, fixLetters, PoolWord, replaySetOrder } from './compose-set';
import { PuzzlePlan, PuzzleSet } from './puzzle-plan';
import { applyFixes, combineMisspellings, hitsMistake, Misspelling } from './spelling';

const { puzzle } = POLICY;
const { questions } = puzzle;
const STEMS = ['ba', 'ce', 'di', 'fo', 'gu', 'ha', 'je', 'ki', 'lo', 'mu', 'na', 'pe', 'ri', 'so', 'tu', 'va', 'we', 'xi', 'yo', 'zu'];
/** Nine letters, three syllables, every one different in its last four letters. */
const lemmaOf = (i: number) => `${STEMS[i % 20]}t${STEMS[Math.floor(i / 20) % 20]}n${STEMS[Math.floor(i / 400) % 20]}${'bcdfghjklm'[i % 10]}`;

const swap = (lemma: string, at: number, wrong: string, decoys: string[], id = `${lemma}-${at}-${wrong}`): Misspelling =>
  ({ id, shown: lemma.slice(0, at) + wrong + lemma.slice(at + 1), wrongIndex: at, correctFix: lemma[at], decoys });
const extra = (lemma: string, at: number, letter: string, decoys: string[], id = `${lemma}+${at}`): Misspelling =>
  ({ id, shown: lemma.slice(0, at) + letter + lemma.slice(at), wrongIndex: at, correctFix: '', decoys });

/** stressedIndex goes to the word's one meaning. */
type WordOver = Partial<PoolWord> & { stressedIndex?: number | null };
const word = (i: number, { stressedIndex = i % 3, ...over }: WordOver = {}): PoolWord => {
  const lemma = over.lemma ?? lemmaOf(i);
  return {
    wordId: `w${i}`, lemma, learnedAt: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString(),
    syllables: [lemma.slice(0, 3), lemma.slice(3, 6), lemma.slice(6)], stressVaries: false,
    // A vowel swap and a doubled consonant past the first syllable, far enough apart to combine.
    misspellings: [swap(lemma, 4, lemma[4] === 'a' ? 'e' : 'a', ['o', 'x']), extra(lemma, 6, lemma[6], ['q', 'x'])],
    meanings: [{ meaningId: `m${i}`, gloss: `nghĩa ${i}`, partOfSpeech: 'noun', cefr: 'B1', ipa: `/${lemma}/`, audioUrl: null, stressedIndex,
      example: { text: `I saw ${lemma} today.`, start: 6, end: 6 + lemma.length } }],
    history: {}, ...over,
  };
};
const pool = (n: number, over: (i: number) => WordOver = () => ({})) => Array.from({ length: n }, (_, i) => word(i, over(i)));
const compose = (words: PoolWord[], over: Partial<Parameters<typeof composeSet>[1]> = {}) =>
  composeSet(words, { seed: 'seed', turnNumber: 1, offerWager: true, lastWagerLemma: null, ...over }, puzzle);
const stageIds = (set: PuzzleSet) => [set.match, set.stress, set.spelling].map((stage) => stage.map((q) => q.wordId));
/** Every word of the set as asked in turn `turn`. */
const played = (words: PoolWord[], set: PuzzleSet, turn: number) => words.map((w) => {
  const history = { ...w.history };
  for (const kind of ['match', 'stress', 'spelling'] as const) {
    const q = set[kind].find((x) => x.wordId === w.wordId);
    if (q) history[kind] = { turn, missed: false, misspellingId: (q as { misspellingId?: string }).misspellingId ?? null };
  }
  return { ...w, history };
});

describe('composeSet', () => {
  it.each([6, 7, 9, 13, 14, 28, 500])('fills a valid set from %i words', (n) => {
    for (const seed of ['a', 'b', 'c', 'd', 'e']) {
      const set = compose(pool(n), { seed })!;
      const stages = stageIds(set);
      expect(stages.map((s) => s.length)).toEqual([questions.match, questions.stress, questions.spelling]);
      for (const stage of stages) expect(new Set(stage).size).toBe(stage.length);
      expect(new Set(set.match.map((q) => q.meaning)).size).toBe(questions.match);

      const all = stages.flat();
      const isRepeating = new Set(all).size < all.length;
      expect(isRepeating).toBe(n < 13);
      if (isRepeating) expect(set.order).toEqual(['spelling', 'stress', 'match']);
      expect(set.notice).toEqual({ repeatsWords: isRepeating, isShort: set.wager === null });
      expect(all).not.toContain(set.wager?.wordId ?? null);
      if (n >= 14) expect(set.wager).not.toBeNull();
    }
  });

  it('returns null without six distinct pairs', () => {
    expect(compose(pool(5))).toBeNull();
    const clash = (n: number) => pool(n, (i) => ({ meanings: [{ ...word(i).meanings[0], gloss: i < 2 ? ['Khách hàng', 'khách  hàng'][i] : `nghĩa ${i}` }] }));
    expect(compose(clash(6))).toBeNull();
    expect(compose(clash(7))).not.toBeNull();
  });

  it('moves a word to another learned meaning when its gloss blocks the sixth pair', () => {
    const shared = (i: number) => ({ ...word(i).meanings[0], gloss: 'chung' });
    for (const seed of ['a', 'b', 'c', 'd']) {
      const set = compose(pool(6, (i) => (i === 0 ? { meanings: [shared(0), { ...shared(0), meaningId: 'm0b', gloss: 'riêng' }] } : i === 1 ? { meanings: [shared(1)] } : {})), { seed })!;
      expect(set.match.map((q) => q.meaning)).toEqual(expect.arrayContaining(['chung', 'riêng']));
    }
  });

  it('drops the stages no word fits', () => {
    const set = compose(pool(8, () => ({ stressedIndex: null, misspellings: [] })))!;
    expect(set).toMatchObject({ order: ['match'], stress: [], spelling: [], wager: null, notice: { repeatsWords: false, isShort: true } });
  });

  it('lets the scarcer stage choose first', () => {
    // The three newest words, first in line for both stages, are the only ones with misspellings.
    const set = compose(pool(20, (i) => (i < 17 ? { misspellings: [] } : {})), { offerWager: false })!;
    expect(set.spelling.map((q) => q.wordId).sort()).toEqual(['w17', 'w18', 'w19']);
    expect(set.stress).toHaveLength(questions.stress);
    expect(set.stress.some((q) => ['w17', 'w18', 'w19'].includes(q.wordId))).toBe(false);
  });

  it('avoids four stresses on the same syllable when another word fits', () => {
    const set = compose(pool(30, (i) => ({ stressedIndex: i === 3 ? 2 : 1, misspellings: [] })), { offerWager: false })!;
    expect(set.stress.map((q) => q.stressedIndex).sort()).toEqual([1, 1, 1, 2]);
  });

  it('asks how one meaning is said when parts of speech stress differently', () => {
    // impact: the noun stresses the first syllable, the verb the second; a meaning of a single syllable has none.
    const impact = (i: number): WordOver => ({
      misspellings: [], stressVaries: true,
      meanings: [
        { ...word(i).meanings[0], meaningId: `noun${i}`, stressedIndex: 0 },
        { ...word(i).meanings[0], meaningId: `verb${i}`, gloss: `động từ ${i}`, partOfSpeech: 'verb', stressedIndex: 1 },
        { ...word(i).meanings[0], meaningId: `none${i}`, gloss: `khác ${i}`, stressedIndex: null },
      ],
    });
    const set = compose(pool(12, impact), { offerWager: false })!;
    expect(set.stress).toHaveLength(questions.stress);
    for (const q of set.stress) {
      const isNoun = q.meaningId.startsWith('noun');
      // The app shows which meaning is asked, so the answer cannot be the other part of speech's.
      expect([q.stressedIndex, q.partOfSpeech, q.meaning!.startsWith('nghĩa')]).toEqual(isNoun ? [0, 'noun', true] : [1, 'verb', false]);
    }
    expect(set.stress.every((q) => !q.meaningId.startsWith('none'))).toBe(true);
  });

  it('names no meaning when every meaning of the word stresses the same syllable', () => {
    const set = compose(pool(30, () => ({ misspellings: [] })), { offerWager: false })!;
    expect(set.stress).toHaveLength(questions.stress);
    expect(set.stress.every((q) => q.meaning === null && q.partOfSpeech === null)).toBe(true);
  });

  it('asks at most two vowel swaps while another kind of mistake exists', () => {
    const vowels = (w: PuzzleSet) => w.spelling.filter((q) => 'aeiouy'.includes(q.shown[q.wrongIndex]) && q.correctFix !== '' && 'aeiouy'.includes(q.correctFix)).length;
    const vowelOnly = (i: number) => ({ misspellings: word(i).misspellings.slice(0, 1) });
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      expect(vowels(compose(pool(20), { seed })!)).toBeLessThanOrEqual(2);
      // Only one word has another kind, wherever it ranks.
      for (const special of [0, 19]) expect(vowels(compose(pool(20, (i) => (i === special ? {} : vowelOnly(i))), { seed })!)).toBe(2);
      expect(vowels(compose(pool(20, vowelOnly), { seed })!)).toBe(3);
    }
  });

  it('prefers unseen words, then missed ones, one per stage', () => {
    const words = pool(40);
    const first = compose(words)!;
    const after = played(words, first, 1);
    const second = compose(after, { turnNumber: 2 })!;
    expect(second.notice.repeatsWords).toBe(false);
    expect(stageIds(second).flat().some((id) => stageIds(first).flat().includes(id))).toBe(false);

    const missed = after.map((w) => (['w0', 'w1'].includes(w.wordId) ? { ...w, history: { match: { turn: 1, missed: true, misspellingId: null } } } : w));
    const third = compose(missed, { turnNumber: 3, offerWager: false })!;
    for (const stage of stageIds(third)) expect(stage.filter((id) => ['w0', 'w1'].includes(id)).length).toBeLessThanOrEqual(1);
    expect(stageIds(third).flat()).toEqual(expect.arrayContaining(['w0', 'w1']));
  });

  it('says so when words of the last turn come back, and changes the mistake', () => {
    const words = pool(14);
    const first = compose(words)!;
    const second = compose(played(words, first, 1), { turnNumber: 2, seed: 'other' })!;
    expect(second.notice.repeatsWords).toBe(true);
    for (const q of second.spelling) expect(q.misspellingId).not.toBe(first.spelling.find((x) => x.wordId === q.wordId)?.misspellingId);
  });

  it('walks through all six stage orders', () => {
    const orders = [1, 2, 3, 4, 5, 6].map((turnNumber) => compose(pool(40), { turnNumber })!.order.join());
    expect(new Set(orders).size).toBe(6);
  });

  it('is deterministic, whatever the pool order', () => {
    expect(compose(pool(40).reverse())).toEqual(compose(pool(40)));
    expect(compose(pool(40), { seed: 'other' })).not.toEqual(compose(pool(40)));
  });

  it('orders a stage from easy to hard and keeps "delete" last', () => {
    const set = compose(pool(30, (i) => ({ meanings: [{ ...word(i).meanings[0], cefr: ['B2', 'A1', 'B1'][i % 3] }] })))!;
    const levels = new Map(pool(30).map((w, i) => [w.wordId, ['A1', 'B1', 'B2'].indexOf(['B2', 'A1', 'B1'][i % 3])]));
    for (const stage of stageIds(set)) expect(stage.map((id) => levels.get(id))).toEqual(stage.map((id) => levels.get(id)!).sort());
    for (const q of [...set.spelling, ...set.wager!.errors]) {
      // Four letters then delete for every error: delete never tells the answer, and a guess on the letters wins one in four.
      expect(q.fixes).toHaveLength(5);
      expect(q.fixes[4]).toBe('');
      expect(new Set(q.fixes.slice(0, 4)).size).toBe(4);
      expect(q.fixes.slice(0, 4).every((f) => f !== '')).toBe(true);
      expect(q.fixes).toContain(q.correctFix);
    }
  });

  it('fills up to four letters with lookalikes of the wrong one, never the wrong letter itself', () => {
    expect(fixLetters(extra('profit', 3, 'f', ['v', 'b']))).toEqual(['v', 'b', 'w', 'h']);
    expect(fixLetters(swap('salary', 3, 'e', ['i', 'o']))).toEqual(['a', 'i', 'o', 'u']);
    expect(fixLetters(extra('across', 2, 'c', ['k', 'c']))).toEqual(['k', 'q', 's', 'x']);
  });

  describe('wager', () => {
    const lemma = 'prescription';
    const mistakes = [swap(lemma, 5, 'k', ['s', 'g']), swap(lemma, 7, 'e', ['a', 'o']), extra(lemma, 9, 't', ['d', 'p'])];
    const long = (over: Partial<PoolWord> = {}) => [
      ...pool(16, () => ({ misspellings: [] })),
      word(99, { lemma, syllables: ['pre', 'scrip', 'tion'], stressedIndex: 1, misspellings: mistakes, learnedAt: '2020-01-01T00:00:00Z', ...over }),
    ];
    // The word is the oldest, so the spelling stage (its only candidate) must not take it.
    const only = (words: PoolWord[], over = {}) => composeSet(words, { seed: 's', turnNumber: 1, offerWager: true, lastWagerLemma: null, ...over },
      { ...puzzle, questions: { ...questions, spelling: 0 } })!;

    it('combines one to three mistakes that all have to be fixed', () => {
      const sizes = new Set<number>();
      for (let i = 0; i < 60; i += 1) {
        const { wager } = only(long(), { seed: `s${i}` });
        sizes.add(wager!.errors.length);
        expect(applyFixes(wager!.shown, wager!.errors)).toBe(lemma);
        for (const e of wager!.errors) expect(applyFixes(wager!.shown, wager!.errors.filter((x) => x !== e))).not.toBe(lemma);
      }
      expect([...sizes].sort()).toEqual([1, 2, 3]);
    });

    it('never puts a mistake in the first syllable', () => {
      const early = [extra(lemma, 1, 'r', ['x', 'q']), swap(lemma, 2, 'i', ['a', 'o'])];
      for (let i = 0; i < 30; i += 1) {
        const { wager } = only(long({ misspellings: [...early, ...mistakes] }), { seed: `s${i}` });
        expect(wager).toMatchObject({ lockedLetters: 3 });
        expect(wager!.shown.startsWith('pre')).toBe(true);
      }
      expect(only(long({ misspellings: [...early, mistakes[0]] })).wager).toBeNull();
    });

    it('hints at its meaning only through an example of a meaning with stress', () => {
      const [base] = word(99, { lemma }).meanings;
      const meanings = [
        { ...base, meaningId: 'plain', stressedIndex: 1, example: null },
        { ...base, meaningId: 'flat', stressedIndex: null },
        { ...base, meaningId: 'hinted', stressedIndex: 1, example: { text: 'Get the prescription.', start: 8, end: 20 } },
      ];
      const { wager } = only(long({ meanings, stressVaries: true }));
      expect(wager).toMatchObject({ meaningId: 'hinted', stressedIndex: 1, context: { text: 'Get the prescription.', start: 8, end: 20 } });
      expect(wager).not.toHaveProperty('meaning');
      expect(wager).not.toHaveProperty('partOfSpeech');
      expect(only(long({ meanings: meanings.slice(0, 2), stressVaries: true })).wager).toBeNull();
    });

    it('needs no example when every meaning of the word stresses the same syllable', () => {
      const [base] = word(99, { lemma }).meanings;
      const { wager } = only(long({ meanings: [{ ...base, meaningId: 'plain', stressedIndex: 1, example: null }] }));
      expect(wager).toMatchObject({ meaningId: 'plain', stressedIndex: 1, context: null });
    });

    it('needs a long word, two mistakes apart, another ending than last time, and room for two pieces', () => {
      expect(only(long())?.wager?.word).toBe(lemma);
      expect(only(long({ misspellings: mistakes.slice(0, 1) })).wager).toBeNull();
      expect(only(long({ misspellings: [swap(lemma, 5, 'k', ['s', 'g']), swap(lemma, 6, 'l', ['n', 'w'])] })).wager).toBeNull();
      expect(only(long({ syllables: ['prescription'] })).wager).toBeNull();
      expect(only(long({ syllables: ['pre', 'scription'] })).wager?.word).toBe(lemma);
      expect(only(long({ syllables: ['prescrip', 'tion'] })).wager).toBeNull();
      // Two mistakes past a first syllable of three letters.
      const short = (shortLemma: string, syllables: string[]) => only(long({
        lemma: shortLemma, syllables, misspellings: [extra(shortLemma, 3, shortLemma[3], ['x', 'q']), swap(shortLemma, 4, 'e', ['a', 'o'])],
      })).wager?.word ?? null;
      expect(short('profit', ['pro', 'fit'])).toBe('profit');
      expect(short('rapids', ['rap', 'ids'])).toBe('rapids');
      expect(short('rapid', ['rap', 'id'])).toBeNull();
      expect(only(long(), { lastWagerLemma: 'information' }).wager).toBeNull();
      expect(only(long(), { lastWagerLemma: 'expensive' }).wager?.word).toBe(lemma);
      const none = only(long(), { offerWager: false });
      expect(none).toMatchObject({ wager: null, notice: { isShort: false } });
    });
  });
});

describe('spelling', () => {
  it('recomputes indexes when a deletion comes before a swap', () => {
    const combined = combineMisspellings('exercise', [swap('exercise', 4, 's', ['k', 'z']), extra('exercise', 2, 'c', ['s', 'k'])])!;
    expect(combined.shown).toBe('excersise');
    expect(combined.errors.map((e) => [e.wrongIndex, e.correctFix])).toEqual([[2, ''], [5, 'c']]);
  });

  it('accepts either letter of a pair only when one is extra', () => {
    expect([2, 3, 4, 5].map((i) => hitsMistake('proffit', { wrongIndex: 3, correctFix: '' }, i))).toEqual([false, true, true, false]);
    expect([3, 4].map((i) => hitsMistake('proffit', { wrongIndex: 3, correctFix: 'x' }, i))).toEqual([true, false]);
  });
});

describe('replaySetOrder', () => {
  it('keeps the questions and stage order, moves everything else, and drops the wager', () => {
    const plan: PuzzlePlan = {
      ...compose(pool(40))!, seed: 'seed', explanationLocale: 'vi-VN', rules: { hearts: 3, visiblePairs: 4, heardFirst: 4 }, reward: { pieces: 1, wagerPieces: 2 },
    };
    const again = replaySetOrder(plan, 'next');
    expect(again).toMatchObject({ order: plan.order, reward: plan.reward, wager: null });
    for (const stage of ['match', 'stress', 'spelling'] as const) {
      const ids = (p: PuzzlePlan) => p[stage].map((q) => q.id);
      expect(ids(again)).not.toEqual(ids(plan));
      expect(ids(again).sort()).toEqual(ids(plan).sort());
    }
    for (const q of again.spelling) {
      const before = plan.spelling.find((x) => x.id === q.id)!;
      expect(q.fixes).not.toEqual(before.fixes);
      expect(q.fixes.toSorted()).toEqual(before.fixes.toSorted());
      expect(q.fixes.at(-1)).toBe('');
    }
  });
});
