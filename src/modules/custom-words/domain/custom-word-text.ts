import { createHash } from 'node:crypto';

const CURLY_APOSTROPHE = /[‘’]/g;

/** The form a lemma is stored in. Typing tasks compare against it, and phone keyboards write straight apostrophes there. */
export const cleanLemma = (text: string) => text.normalize('NFC').replace(CURLY_APOSTROPHE, "'").replace(/\s+/g, ' ').trim();

/** Equals lower(btrim(lemma)), the words unique index, only for a lemma stored through `cleanLemma`. */
export const normalizeText = (text: string) => cleanLemma(text).toLowerCase();

// Per user: a draft shaped by someone's own words is never served to anyone else.
export const contextKey = (userId: string, context: string) => `sense:${userId}:${createHash('sha256').update(normalizeText(context)).digest('hex')}`;

// Per source revision: a republished Meaning needs a new translation, its old one would no longer publish.
export const translationKey = (meaningId: string, sourcePublicationId: string) => `meaning:${meaningId}:${sourcePublicationId}`;

/** IPA without the /slashes/ or [brackets] editors may type; null when nothing is left. */
export const bareIpa = (ipa: string | null | undefined) => ipa?.normalize('NFC').trim().replace(/^[/[]+|[/\]]+$/g, '').trim() || null;

// Keyed by sound, not spelling: "read" (past) and "red" share /rɛd/. The key never reveals the word.
export const audioKey = (voice: string, accent: string, ipa: string) =>
  `tts/${voice}/${accent}/${createHash('sha256').update(ipa).digest('hex')}.mp3`;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wholeWord = (word: string) => new RegExp(`(?<![\\p{L}'’])${escapeRegExp(word)}(?![\\p{L}])`, 'iu');

/** Regular inflections of a dictionary form: run → runs, running; try → tries, tried; make → making. */
function regularForms(word: string): string[] {
  const forms = [`${word}s`, `${word}es`, `${word}ed`, `${word}d`, `${word}ing`];
  if (/[^aeiou]y$/i.test(word)) forms.push(`${word.slice(0, -1)}ies`, `${word.slice(0, -1)}ied`);
  if (/[^aeiou]e$/i.test(word)) forms.push(`${word.slice(0, -1)}ing`);
  if (/[^aeiou][aeiou][^aeiouwxy]$/i.test(word)) forms.push(`${word}${word.slice(-1)}ed`, `${word}${word.slice(-1)}ing`);
  return forms;
}

/**
 * The target as a whole word, never inside another one ("go" in "gold"). A model that answers with the dictionary
 * form while the sentence inflects it regularly still gets its highlight; irregular forms rely on the prompt.
 */
export function locateTarget(text: string, target: string) {
  const wanted = target.trim();
  if (!wanted) return null;
  for (const form of [wanted, ...(wanted.includes(' ') ? [] : regularForms(wanted))]) {
    const match = wholeWord(form).exec(text);
    if (match) return { start: match.index, end: match.index + match[0].length };
  }
  return null;
}
