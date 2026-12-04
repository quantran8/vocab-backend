import { describe, expect, it } from 'vitest';
import { GeneratedEntry, GeneratedMeaning } from '../build.types';
import { corpusContradictions, LemmaGroup, rankProblems, senseTiers } from './rank';

const meaning = (meaningId: string): GeneratedMeaning => ({
  meaningId, senseKeys: [], cefrLevel: 'A1', gloss: meaningId, definition: '', ipaUs: '/x/', topic: 't', examples: [],
});
const entry = (pos: GeneratedEntry['pos']) => ({ key: `take|${pos}`, lemma: 'take', pos } as GeneratedEntry);
const group = (items: [GeneratedEntry['pos'], string, number | null][]): LemmaGroup => ({
  lemma: 'take', sourceHash: 'h', meanings: items.map(([pos, id, semcorCount]) => ({ entry: entry(pos), m: meaning(id), semcorCount })),
});

describe('senseTiers', () => {
  it('uses the model tiers', () => {
    const g = group([['verb', 'create', 120], ['verb', 'cause', 702]]);
    const out = senseTiers(g, { key: 'take', sourceHash: 'h', model: 'm', tiers: { create: 'common', cause: 'core' } })!;
    expect(out).toEqual(new Map([['create', 'common'], ['cause', 'core']]));
  });

  it('flags a clear inversion between parts of speech, not within one or at the same tier', () => {
    const g = group([['noun', 'film-take', 0], ['verb', 'get-hold', 135], ['verb', 'need-time', 74]]);
    expect(corpusContradictions(g, { 'film-take': 'core', 'get-hold': 'common', 'need-time': 'common' })).toHaveLength(2);
    expect(corpusContradictions(g, { 'film-take': 'peripheral', 'get-hold': 'core', 'need-time': 'common' })).toEqual([]);
    expect(corpusContradictions(g, { 'film-take': 'common', 'get-hold': 'common', 'need-time': 'core' })).toEqual([]);
    expect(corpusContradictions(group([['verb', 'used-to', 0], ['noun', 'purpose', 25]]), { 'used-to': 'core', purpose: 'peripheral' })).toEqual([]);
  });

  it('needs every meaning and at least one core one', () => {
    const g = group([['verb', 'a', 1], ['verb', 'b', 2]]);
    const out = (tiers: [string, 'core' | 'common' | 'peripheral'][]) => ({ words: [{ lemma: 'take', meanings: tiers.map(([id, senseTier]) => ({ id, senseTier })) }] });
    expect(rankProblems([g], out([['a', 'core']]))).toEqual(['take b: missing']);
    expect(rankProblems([g], out([['a', 'common'], ['b', 'peripheral']]))).toEqual(['take: no core meaning']);
    expect(rankProblems([g], out([['a', 'core'], ['b', 'core']]))).toEqual([]);
  });

  it('needs a current tiered rank for a word with several meanings, but not for a single one', () => {
    const g = group([['verb', 'a', 1], ['verb', 'b', 2]]);
    expect(senseTiers(g, undefined)).toBeNull();
    expect(senseTiers(g, { key: 'take', sourceHash: 'old', model: 'm', tiers: { a: 'core', b: 'common' } })).toBeNull();
    expect(senseTiers(g, { key: 'take', sourceHash: 'h', model: 'm', frequencies: { a: 90, b: 40 } })).toBeNull();
    expect(senseTiers(group([['verb', 'a', 1]]), undefined)).toEqual(new Map([['a', 'core']]));
  });
});
