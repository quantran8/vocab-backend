import { describe, expect, it } from 'vitest';
import { locateMistake, stressedIndex, stressOf, syllableCount, syllableCounts, wordFormInput, wordFormProblems } from './word-forms';

const word = (meaningIpas: string[], dictionaryIpas = meaningIpas) => ({ meaningIpas, dictionaryIpas });
const form = (syllables: string[], stressVaries = false) => ({ syllables, stressVaries });

describe('stress', () => {
  it('counts vowels, diphthongs as one', () => {
    expect(['/ɪkˈspensɪv/', '/ˈeriə/', '/ˈɡoʊɪŋ/', '/praɪs/', '/kriˈeɪt/'].map(syllableCount)).toEqual([3, 3, 2, 1, 2]);
    expect(['/ɪkˈspensɪv/', '/ˈeriə/', '/kɹiːˈeɪt/', '/praɪs/', '/ˈʌpˈɡreɪd/'].map(stressOf)).toEqual([1, 0, 1, null, null]);
  });

  it('lets a word be cut as dictionaries do where CMUdict adds a schwa', () => {
    expect(['/ˈaʊər/', '/riˈkwaɪər/', '/ˈterərˌɪzəm/', '/ˈmenʃən/'].map(syllableCounts)).toEqual([[2, 1], [3, 2], [4, 3], [2]]);
    expect(stressedIndex(word(['/riˈkwaɪər/']), form(['re', 'quire']))).toBe(1);
  });

  it('is asked only when every pronunciation agrees', () => {
    expect(stressedIndex(word(['/ɪkˈspensɪv/']), form(['ex', 'pen', 'sive']))).toBe(1);
    expect(stressedIndex(word(['/ˈfæməli/'], ['/ˈfæməli/', '/ˈfæmli/']), form(['fam', 'i', 'ly']))).toBe(0);
    expect(stressedIndex(word(['/ˈrekərd/', '/rɪˈkɔːrd/']), form(['rec', 'ord']))).toBeNull();
    expect(stressedIndex(word(['/əpˈdeɪt/'], ['/əpˈdeɪt/', '/ˈʌpˌdeɪt/']), form(['up', 'date']))).toBeNull();
    expect(stressedIndex(word(['/ɪkˈspensɪv/']), form(['ex', 'pen', 'sive'], true))).toBeNull();
    expect(stressedIndex(word(['/praɪs/']), form(['price']))).toBeNull();
    expect(stressedIndex(word(['/ˈbɪznəs/']), form(['bus', 'i', 'ness']))).toBeNull();
  });
});

describe('misspellings', () => {
  it('finds the one wrong or extra letter', () => {
    expect(locateMistake('salary', 'salery')).toEqual({ wrongIndex: 3, correctFix: 'a' });
    expect(locateMistake('profit', 'proffit')).toEqual({ wrongIndex: 3, correctFix: '' });
    expect(locateMistake('exercise', 'excercise')).toEqual({ wrongIndex: 2, correctFix: '' });
    for (const [lemma, shown] of [['afford', 'aford'], ['receive', 'recieve'], ['salary', 'salary'], ['salary', 'sallery']]) expect(locateMistake(lemma, shown)).toBeNull();
  });

  it('rejects real words, bad decoys and wrong syllables', () => {
    const input = wordFormInput([{ lemma: 'price', meaningIpas: ['/praɪs/'], dictionaryIpas: [], glosses: [] }]);
    const check = (shown: string, decoys: string[], syllables = ['price']) =>
      wordFormProblems(input, { words: [{ lemma: 'price', syllables, stressVaries: false, misspellings: [{ shown, decoys }] }] }, new Set(['price', 'prime', 'pride', 'prize']));
    expect(check('prise', ['x', ''])).toEqual([]);
    expect(check('prize', ['x', 's'])).toHaveLength(1);
    expect(check('prise', ['d', 'x'])).toEqual(['price: "prise": decoy "d" gives the real word "pride"']);
    expect(check('prise', ['c', 'x']).length).toBeGreaterThan(0);
    expect(check('prise', ['s', 'x'])).toHaveLength(1);
    expect(check('prise', ['x'])).toHaveLength(1);
    expect(check('prise', ['x', ''], ['pri', 'ce'])).toHaveLength(1);
    expect(wordFormProblems(input, { words: [] }, new Set())).toEqual(['price: missing']);
  });
});
