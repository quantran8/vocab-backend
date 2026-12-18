import { GeneratedEntry } from '../build.types';
import { LexiconEntry } from '../lexicon/lexicon.types';

/** Equivalents in a meaningText ("cầm, nắm (bằng tay)" → cầm, nắm), so near-synonym lists compare term by term. */
export function terms(meaningText: string): string[] {
  return meaningText
    .toLowerCase()
    .replace(/[(（][^)）]*[)）]/g, ' ')
    .split(/[,;/、，；،]/)
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The headword and its forms, the words a "pick the word for this meaning" question has as its answer. */
export const headwordForms = (lemma: string, lexiconEntry: LexiconEntry | undefined) =>
  [...new Set([lemma, ...(lexiconEntry?.forms ?? [])].map((f) => f.toLowerCase()))];

/**
 * Headword forms that a card's meaning text shows, as in "vì, do (because of)" or "on a surface": the question would
 * print its answer. A form that is itself one of the equivalents ("no, nada", a loanword) is the real translation.
 */
export function leakedForms(meaningText: string, forms: string[]): string[] {
  const own = new Set(terms(meaningText));
  return forms.filter((f) => !own.has(f) && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(f)}(?![\\p{L}\\p{N}])`, 'iu').test(meaningText));
}

export const translationLeakProblem = (leaked: string[]) =>
  `leaks_headword: meaningText contains the English headword (${leaked.join(', ')}), which gives the answer away when learners pick the word for this meaning; write it only in the target language, translating patterns such as "because of" or "used to" instead of quoting them`;

export const glossLeakProblem = (gloss: string, leaked: string[]) =>
  `gloss "${gloss}" contains the headword (${leaked.join(', ')}), which gives the answer away when learners pick the word for this meaning; name the sense without it`;

/** Entries whose stored glosses name their own headword, with a fix note per entry, so generate redoes them. */
export function glossLeakProblems(entries: GeneratedEntry[], lexiconByKey: Map<string, LexiconEntry>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const entry of entries) {
    const forms = headwordForms(entry.lemma, lexiconByKey.get(entry.key));
    const problems = entry.meanings.flatMap((m) => {
      const leaked = leakedForms(m.gloss, forms);
      return leaked.length ? [glossLeakProblem(m.gloss, leaked)] : [];
    });
    if (problems.length) out.set(entry.key, problems);
  }
  return out;
}
