import { leakedForms, translationLeakProblem } from './leaks';

export interface TranslationText { meaningText: string; definitionText: string; exampleTranslations: string[] }

// Every locale also takes plain Latin: names, brands and quoted grammar words ("can", "Bluetooth").
const LOCALE_SCRIPTS: Record<string, string[]> = {
  'hi-IN': ['Devanagari'],
  'ja-JP': ['Han', 'Hiragana', 'Katakana'],
  'ko-KR': ['Hangul', 'Han'],
  'zh-CN': ['Han'],
  'zh-TW': ['Han', 'Bopomofo'],
  'th-TH': ['Thai'],
  'ar-SA': ['Arabic'],
};

const allowedLetter = (locale: string) =>
  new RegExp(`[${['Latin', 'Common', 'Inherited', ...(LOCALE_SCRIPTS[locale] ?? [])].map((s) => `\\p{scx=${s}}`).join('')}]`, 'u');

// Latin letters only Vietnamese uses, so a stray Vietnamese word is caught inside any other language.
const VIETNAMESE_ONLY = /[ăĂđĐơƠưƯẠ-ỹ]/u;

// Common characters written differently in Simplified Chinese, so a Traditional word is caught in zh-CN.
const TRADITIONAL_ONLY = /[們個這說會對時來為過學國發經頭麼樣還開關門車見貝馬魚鳥語話讀寫買賣聽覺體點電腦網頁書畫與於從後無愛氣機樂東長應當實現讓給紅綠邊遠進運動錢銀問間題類顏風飛萬幾歲難雙雜離雲專業嚴舉義習鄉裝處備歡觀權極構標樹橋檢樓決況濟漢滿熱營獨獲環畢療盡監盤確禮種稱積穩競筆節範簡紀約紙級純納細終組結絕統絲維緊線練總績織繼續聯聲職臉舊藝衛製規視親計訂討訓記訪設許訴詞試詩詳誠誤誰課調談請論謝證識譯議護變豐貓貨責貴費資賞質贈趕軍軟較載輕輛輸轉辦農遊違適遲遷選遺郵鄰醫釋鐵鋼錄錯鍵鎖鏡鐘閉閱陣陰陳陸陽隊階際隨險隱雖雞靈靜頂項順須預領頻顆願顧飯飲飾養餘館駕驗騎髒鬥黃黨齊]/u;

/** Letters a translation into this locale cannot contain, such as "sẽ" in a Thai sentence. */
export function foreignLetters(locale: string, text: string): string[] {
  const allowed = allowedLetter(locale);
  return [...new Set(text.normalize('NFC').match(/\p{L}/gu))]
    .filter((c) => !allowed.test(c) || (locale !== 'vi-VN' && VIETNAMESE_ONLY.test(c)) || (locale === 'zh-CN' && TRADITIONAL_ONLY.test(c)));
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
