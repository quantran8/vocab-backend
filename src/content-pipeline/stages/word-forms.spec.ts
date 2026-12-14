import { describe, expect, it } from 'vitest';
import { locateMistake, meaningStress, stressOf, syllableCount, syllableCounts, wordFormInput, wordFormProblems } from './word-forms';

describe('stress', () => {
  it('counts vowels, diphthongs as one', () => {
    expect(['/ɪkˈspensɪv/', '/ˈeriə/', '/ˈɡoʊɪŋ/', '/praɪs/', '/kriˈeɪt/'].map(syllableCount)).toEqual([3, 3, 2, 1, 2]);
    expect(['/ɪkˈspensɪv/', '/ˈeriə/', '/kɹiːˈeɪt/', '/praɪs/', '/ˈʌpˈɡreɪd/'].map(stressOf)).toEqual([1, 0, 1, null, null]);
  });

  it('lets a word be cut as dictionaries do where CMUdict adds a schwa', () => {
    expect(['/ˈaʊər/', '/riˈkwaɪər/', '/ˈterərˌɪzəm/', '/ˈælɡəˌrɪðəm/', '/ˈmenʃən/'].map(syllableCounts)).toEqual([[2, 1], [3, 2], [4, 3], [4, 3], [2]]);
    expect(meaningStress('/riˈkwaɪər/', ['re', 'quire'])).toBe(1);
    expect(meaningStress('/ˈterərˌɪzəm/', ['ter', 'ror', 'ism'])).toBe(0);
  });

  it('follows each meaning\'s own pronunciation', () => {
    expect(meaningStress('/ɪkˈspensɪv/', ['ex', 'pen', 'sive'])).toBe(1);
    expect(meaningStress('/ˈɪmpækt/', ['im', 'pact'])).toBe(0);
    expect(meaningStress('/ɪmˈpækt/', ['im', 'pact'])).toBe(1);
    expect(meaningStress('/praɪs/', ['price'])).toBeNull();
    expect(meaningStress('/ˈbɪznəs/', ['bus', 'i', 'ness'])).toBeUndefined();
    expect(meaningStress('/ˈʌpˈɡreɪd/', ['up', 'grade'])).toBeUndefined();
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
    const input = wordFormInput([{ lemma: 'price', meaningIpas: ['/praɪs/'], partsOfSpeech: {}, glosses: [] }]);
    const check = (shown: string, decoys: string[], syllables = ['price']) =>
      wordFormProblems(input, { words: [{ lemma: 'price', syllables, misspellings: [{ shown, decoys }] }] }, new Set(['price', 'prime', 'pride', 'prize']));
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
