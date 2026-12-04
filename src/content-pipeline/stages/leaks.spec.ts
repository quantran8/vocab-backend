import { describe, expect, it } from 'vitest';
import { GeneratedEntry } from '../build.types';
import { LexiconEntry } from '../lexicon/lexicon.types';
import { glossLeakProblems, headwordForms, leakedForms } from './leaks';

describe('headword leaks', () => {
  it('finds the headword quoted in a translation, in any script and with full-width brackets', () => {
    expect(leakedForms('vì, do (because of)', ['because'])).toEqual(['because']);
    expect(leakedForms('(as well) cũng, nữa', ['well'])).toEqual(['well']);
    expect(leakedForms('以前は〜していた（used to）', ['use', 'used', 'uses'])).toEqual(['used']);
    expect(leakedForms('on a surface', ['on'])).toEqual(['on']);
  });

  it('accepts a form that is itself an equivalent, and letters inside other words', () => {
    expect(leakedForms('no, nada', ['no'])).toEqual([]);
    expect(leakedForms('tomada, take', ['take'])).toEqual([]);
    expect(leakedForms('tôi', ['i', 'me'])).toEqual([]);
    expect(leakedForms('vì, do', ['because'])).toEqual([]);
  });

  it('collects the lemma and lexicon forms, and flags entries with a leaking gloss', () => {
    const lex = { key: 'on|preposition', forms: ['On'] } as LexiconEntry;
    expect(headwordForms('on', lex)).toEqual(['on']);
    const entry = {
      key: 'on|preposition', lemma: 'on', meanings: [{ gloss: 'on a surface' }, { gloss: 'touching the top' }],
    } as GeneratedEntry;
    const problems = glossLeakProblems([entry], new Map([[lex.key, lex]]));
    expect([...problems.keys()]).toEqual(['on|preposition']);
    expect(problems.get('on|preposition')).toHaveLength(1);
  });
});
