import { planView, PuzzlePlan } from './puzzle-plan';
import { PuzzleEvent, replayEvents } from './replay-events';

const base = (id: string, word: string) => ({ id, wordId: `w-${word}`, meaningId: `m-${word}`, word, audioUrl: null });
const plan: PuzzlePlan = {
  seed: 'seed', explanationLocale: 'vi-VN',
  rules: { hearts: 3, visiblePairs: 4, heardFirst: 4 }, reward: { pieces: 1, wagerPieces: 2 },
  order: ['spelling', 'stress', 'match'],
  match: [{ ...base('q1', 'price'), meaning: 'giá' }, { ...base('q2', 'nurse'), meaning: 'y tá' }, { ...base('q3', 'screen'), meaning: 'màn hình' }],
  stress: [{ ...base('q4', 'expensive'), meaning: 'đắt', partOfSpeech: 'adjective', ipa: '/ɪkˈspensɪv/', syllables: ['ex', 'pen', 'sive'], stressedIndex: 1 }],
  spelling: [
    { ...base('q5', 'salary'), meaning: 'lương', misspellingId: 'x1', shown: 'salery', wrongIndex: 3, fixes: ['i', 'a', 'o', 'u', ''], correctFix: 'a' },
    { ...base('q6', 'profit'), meaning: 'lợi nhuận', misspellingId: 'x2', shown: 'proffit', wrongIndex: 3, fixes: ['v', 'b', 'w', 'h', ''], correctFix: '' },
  ],
  wager: {
    ...base('q7', 'exercise'), context: { text: 'Swimming is good exercise.', start: 17, end: 25 }, ipa: '/ˈeksərsaɪz/', syllables: ['ex', 'er', 'cise'], stressedIndex: 0, shown: 'excersise',
    errors: [{ wrongIndex: 2, fixes: ['s', 'k', 'q', 'x', ''], correctFix: '' }, { wrongIndex: 5, fixes: ['c', 'k', 'z', 'q', ''], correctFix: 'c' }],
  },
  notice: { repeatsWords: false, isShort: true },
};

type Draft = PuzzleEvent extends infer E ? E extends PuzzleEvent ? Omit<E, 'seq'> : never : never;
const seq = (events: Draft[]) => events.map((e, i) => ({ seq: i + 1, ...e })) as PuzzleEvent[];
const spell = (questionId: string, letterIndex: number, fix?: string): Draft => ({ type: 'spelling', questionId, letterIndex, ...(fix !== undefined && { fix }) });
const stress = (syllableIndex: number): Draft => ({ type: 'stress', questionId: 'q4', syllableIndex });
const match = (wordQuestionId: string, meaningQuestionId = wordQuestionId): Draft => ({ type: 'match', wordQuestionId, meaningQuestionId });
const letter = (letterIndex: number, fix?: string): Draft => ({ type: 'wager_letter', letterIndex, ...(fix !== undefined && { fix }) });
const done: Draft = { type: 'wager_word_done' };

const SPELLED = [spell('q5', 3, 'a'), spell('q6', 3, '')];
const CLEARED = [...SPELLED, stress(1), match('q2'), match('q1'), match('q3')];
const ACCEPTED: Draft[] = [...CLEARED, { type: 'wager', accepted: true }];
const FIXED = [...ACCEPTED, letter(5, 'c'), letter(2, '')];

const cases: Record<string, Draft[]> = {
  'clears and stops': [...CLEARED, { type: 'wager', accepted: false }],
  'clears after deleting a letter that needed replacing': [spell('q5', 3, ''), ...CLEARED.slice(1), { type: 'wager', accepted: false }],
  'clears with two mistakes': [spell('q5', 0), spell('q6', 4, ''), stress(1), match('q1', 'q2'), match('q1'), match('q2'), match('q3'), { type: 'wager', accepted: false }],
  'runs out of hearts in stress': [spell('q5', 3, 'i'), spell('q6', 0), stress(2)],
  'runs out of hearts on the board': [...SPELLED, stress(1), match('q1', 'q2'), match('q2', 'q1'), match('q1', 'q3')],
  'wins the wager, fixes in any order': [...FIXED, done, { type: 'wager_stress', syllableIndex: 0 }],
  'wins after changing a correct letter and putting it back': [...ACCEPTED, letter(3, 'a'), letter(5, 'k'), letter(3, 'e'), letter(5, 'c'), letter(2, ''), done, { type: 'wager_stress', syllableIndex: 0 }],
  'wins after deleting a correct letter and putting it back': [...ACCEPTED, letter(3, ''), letter(5, 'c'), letter(3, 'e'), letter(2, ''), done, { type: 'wager_stress', syllableIndex: 0 }],
  'loses the wager on a changed correct letter': [...FIXED, letter(3, 'a'), done],
  'loses the wager on a changed letter of the first syllable': [...FIXED, letter(1, 'a'), done],
  'loses the wager on a deleted correct letter': [...FIXED, letter(3, ''), done],
  'loses the wager on a wrong fix': [...ACCEPTED, letter(2, 's'), letter(5, 'c'), done],
  'loses the wager by stopping early': [...ACCEPTED, letter(2, ''), done],
  'loses the wager without touching a letter': [...ACCEPTED, done],
  'loses the wager on the stress': [...FIXED, done, { type: 'wager_stress', syllableIndex: 2 }],
  'refuses an unfinished attempt': SPELLED,
  'refuses a missing wager decision': CLEARED,
  'refuses events after the end': [spell('q5', 0), spell('q6', 0), stress(0), match('q1')],
  'refuses questions out of order': [spell('q6', 3, '')],
  'refuses another stage': [stress(1)],
  'refuses a card already matched': [...SPELLED, stress(1), match('q1'), match('q1')],
  'refuses a fix on a correct letter': [spell('q5', 0, 'a')],
  'refuses a wrong letter without a fix': [spell('q5', 3)],
  'refuses a fix that was not offered': [spell('q5', 3, 'u')],
  'refuses a syllable that does not exist': [...SPELLED, stress(3)],
  'refuses a wager letter without a replacement': [...ACCEPTED, letter(3)],
  'refuses a replacement that is not a letter': [...ACCEPTED, letter(3, 'E')],
  'refuses the stress before the word is done': [...FIXED, { type: 'wager_stress', syllableIndex: 0 }],
};
const run = (name: string) => {
  const replay = replayEvents(plan, seq(cases[name]));
  return replay.ok ? replay.result : null;
};

/** A replay after running out of hearts in stress: spelling stays cleared, no wager. */
const replayPlan: PuzzlePlan = { ...plan, wager: null, reward: { pieces: 1, wagerPieces: 0 }, startStage: 'stress' };
const replayCases: Record<string, Draft[]> = {
  'replay clears from the lost stage': [stress(1), match('q2'), match('q1'), match('q3')],
  'replay runs out of hearts again on the board': [stress(0), match('q1', 'q2'), match('q2', 'q1')],
  'replay refuses the stages already cleared': [...SPELLED, stress(1), match('q2'), match('q1'), match('q3')],
};
const runReplay = (name: string) => {
  const replay = replayEvents(replayPlan, seq(replayCases[name]));
  return replay.ok ? replay.result : null;
};

describe('replayEvents', () => {
  it.each([
    ['clears and stops', 'cleared', 3, 1],
    ['clears after deleting a letter that needed replacing', 'cleared', 2, 1],
    ['clears with two mistakes', 'cleared', 1, 1],
    ['runs out of hearts in stress', 'out_of_hearts', 0, 0],
    ['runs out of hearts on the board', 'out_of_hearts', 0, 0],
    ['wins the wager, fixes in any order', 'wager_won', 3, 2],
    ['wins after changing a correct letter and putting it back', 'wager_won', 3, 2],
    ['wins after deleting a correct letter and putting it back', 'wager_won', 3, 2],
    ['loses the wager on a changed correct letter', 'wager_lost', 3, 0],
    ['loses the wager on a changed letter of the first syllable', 'wager_lost', 3, 0],
    ['loses the wager on a deleted correct letter', 'wager_lost', 3, 0],
    ['loses the wager on a wrong fix', 'wager_lost', 3, 0],
    ['loses the wager by stopping early', 'wager_lost', 3, 0],
    ['loses the wager without touching a letter', 'wager_lost', 3, 0],
    ['loses the wager on the stress', 'wager_lost', 3, 0],
  ])('%s', (name, outcome, heartsLeft, pieces) => {
    expect(run(name)).toMatchObject({ outcome, heartsLeft, pieces });
  });

  it.each(Object.keys(cases).filter((name) => name.startsWith('refuses')))('%s', (name) => {
    expect(run(name)).toBeNull();
  });

  it('refuses a gap in seq', () => {
    expect(replayEvents(plan, seq(cases['clears and stops']).slice(1)).ok).toBe(false);
  });

  it('ends at cleared without a wager, and pays nothing on a practice turn', () => {
    const practice = { ...plan, wager: null, reward: { pieces: 0, wagerPieces: 0 } };
    expect(replayEvents(practice, seq(CLEARED))).toMatchObject({ ok: true, result: { outcome: 'cleared', pieces: 0 } });
  });

  it('names the stage the hearts ran out in', () => {
    expect(run('runs out of hearts in stress')!.lostStage).toBe('stress');
    expect(run('runs out of hearts on the board')!.lostStage).toBe('match');
    expect(run('clears and stops')!.lostStage).toBeNull();
  });

  it('starts a replay at the lost stage with full hearts', () => {
    expect(runReplay('replay clears from the lost stage')).toMatchObject({ outcome: 'cleared', heartsLeft: 3, pieces: 1, lostStage: null });
    expect(runReplay('replay runs out of hearts again on the board')).toMatchObject({ outcome: 'out_of_hearts', pieces: 0, lostStage: 'match' });
    expect(runReplay('replay refuses the stages already cleared')).toBeNull();
    expect(replayEvents({ ...replayPlan, order: ['spelling', 'match'] }, seq([match('q1')])).ok).toBe(false);
  });

  it('records only answered words, a wrong pair against its English card', () => {
    const asked = run('runs out of hearts on the board')!.asked;
    expect(asked.map((a) => [a.kind, a.wordId, a.missed])).toEqual([
      ['spelling', 'w-salary', false], ['spelling', 'w-profit', false], ['stress', 'w-expensive', false], ['match', 'w-price', true], ['match', 'w-nurse', true],
    ]);
    expect(asked[0].misspellingId).toBe('x1');
    expect(run('clears with two mistakes')!.asked.find((a) => a.wordId === 'w-price')).toMatchObject({ missed: true });
    expect(run('clears and stops')!.asked.some((a) => a.kind === 'wager')).toBe(false);
    expect(run('loses the wager on a wrong fix')!.asked.at(-1)).toMatchObject({ kind: 'wager', missed: true });
  });

  // iOS and Android grade the same file. Regenerate with `pnpm test:unit -u` whenever the rules change, then copy it to the apps.
  it('matches the fixture shared with the apps', async () => {
    const view = (all: Record<string, Draft[]>, grade: (name: string) => ReturnType<typeof run>) => Object.entries(all).map(([name, events]) => {
      const result = grade(name);
      return { name, events: seq(events), result: result && { outcome: result.outcome, heartsLeft: result.heartsLeft, pieces: result.pieces } };
    });
    const fixture = {
      plan: planView(plan),
      cases: view(cases, run),
      replay: { plan: planView(replayPlan), cases: view(replayCases, runReplay) },
    };
    await expect(`${JSON.stringify(fixture, null, 1)}\n`).toMatchFileSnapshot('../../../../test/fixtures/puzzle-replay.json');
  });

  it('keeps server ids out of the view', () => {
    expect(JSON.stringify(planView(plan))).not.toMatch(/wordId|meaningId|misspellingId|seed/);
  });
});
