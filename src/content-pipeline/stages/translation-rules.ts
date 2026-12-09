import { leakedForms, translationLeakProblem } from './leaks';

export interface TranslationText { meaningText: string; definitionText: string; exampleTranslations: string[] }

// Every locale also takes plain Latin: names, brands and quoted grammar words ("can", "Bluetooth").
const LOCALE_SCRIPTS: Record<string, string[]> = {
  'hi-IN': ['Devanagari'],
  'ja-JP': ['Han', 'Hiragana', 'Katakana'],
  'ko-KR': ['Hangul', 'Han'],
  'zh-TW': ['Han', 'Bopomofo'],
  'th-TH': ['Thai'],
  'ar-SA': ['Arabic'],
};

const allowedLetter = (locale: string) =>
  new RegExp(`[${['Latin', 'Common', 'Inherited', ...(LOCALE_SCRIPTS[locale] ?? [])].map((s) => `\\p{scx=${s}}`).join('')}]`, 'u');

// Latin letters only Vietnamese uses, so a stray Vietnamese word is caught inside any other language.
const VIETNAMESE_ONLY = /[ăĂđĐơƠưƯẠ-ỹ]/u;

/** Letters a translation into this locale cannot contain, such as "sẽ" in a Thai sentence. */
export function foreignLetters(locale: string, text: string): string[] {
  const allowed = allowedLetter(locale);
  return [...new Set(text.normalize('NFC').match(/\p{L}/gu))]
    .filter((c) => !allowed.test(c) || (locale !== 'vi-VN' && VIETNAMESE_ONLY.test(c)));
}

/** What code alone rejects in a translation; none of these may be stored or loaded. */
export function translationRuleProblems(locale: string, t: TranslationText, forms: string[]): string[] {
  const leaked = leakedForms(t.meaningText, forms);
  const foreign = foreignLetters(locale, [t.meaningText, t.definitionText, ...t.exampleTranslations].join(' '));
  return [
    ...(leaked.length ? [translationLeakProblem(leaked)] : []),
    ...(foreign.length ? [`wrong_script: letters from another language (${foreign.join(' ')}); write every field in the target language`] : []),
  ];
}
