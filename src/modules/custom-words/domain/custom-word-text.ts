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

export function locateTarget(text: string, target: string) {
  const start = text.toLowerCase().indexOf(target.trim().toLowerCase());
  return start < 0 || !target.trim() ? null : { start, end: start + target.trim().length };
}
