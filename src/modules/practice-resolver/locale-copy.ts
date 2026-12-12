import { ApiError } from '../../common/http/api-error';
import arSA from './locale/ar-SA.json';
import enUS from './locale/en-US.json';
import esMX from './locale/es-MX.json';
import hiIN from './locale/hi-IN.json';
import idID from './locale/id-ID.json';
import jaJP from './locale/ja-JP.json';
import koKR from './locale/ko-KR.json';
import ptBR from './locale/pt-BR.json';
import thTH from './locale/th-TH.json';
import viVN from './locale/vi-VN.json';
import zhCN from './locale/zh-CN.json';
import zhTW from './locale/zh-TW.json';

// Every language learning content is published in; each needs the task copy too.
const COPY: Record<string, Record<string, string>> = {
  'vi-VN': viVN, 'en-US': enUS, 'hi-IN': hiIN, 'es-MX': esMX, 'ja-JP': jaJP, 'pt-BR': ptBR,
  'ko-KR': koKR, 'zh-TW': zhTW, 'zh-CN': zhCN, 'th-TH': thTH, 'ar-SA': arSA, 'id-ID': idID,
};

const FALLBACK_LOCALE = 'en-US';

// A locale without copy (an older client's) reads in English; a missing key is still an error (§2.5).
export function copyFor(locale: string, key: string) {
  const text = COPY[locale]?.[key] ?? COPY[FALLBACK_LOCALE][key];
  if (!text) throw new ApiError('CONTENT_UNAVAILABLE', `Missing copy ${key} for ${locale}`);
  return text;
}

export const hasLocaleCopy = (locale: string) => locale in COPY;
export const SUPPORTED_LOCALES = Object.keys(COPY);
