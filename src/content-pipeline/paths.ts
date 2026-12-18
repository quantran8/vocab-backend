import { join, resolve } from 'node:path';

export const CONTENT_DIR = resolve(process.env.CONTENT_DIR ?? 'content');
export const SOURCES_DIR = join(CONTENT_DIR, 'sources');
export const BUILD_DIR = join(CONTENT_DIR, 'build');
export const LEXICON_FILE = join(BUILD_DIR, 'lexicon.json');
/** Real spellings, inflected forms and British variants included. */
export const SPELLINGS_FILE = join(BUILD_DIR, 'spellings.json');
// Keyed by lemma and shared by every collection, as a Word is.
export const WORD_FORMS_FILE = join(BUILD_DIR, 'word-forms.jsonl');
export const WORD_FORM_REVIEWS_FILE = join(BUILD_DIR, 'word-forms.reviews.jsonl');

/** Reviewed word list of a collection that is not a rule over the sources. */
export const wordListPath = (slug: string) => join(CONTENT_DIR, 'wordlists', `${slug}.tsv`);

export const collectionDir = (slug: string) => join(BUILD_DIR, slug);
