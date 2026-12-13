/** Canonical language -> MangaDex `translatedLanguage` (verified live). */
export const TO_MANGADEX: Readonly<Record<string, string>> = {
  en: 'en',
  es: 'es',
  'es-419': 'es-la',
  'pt-BR': 'pt-br',
  fr: 'fr',
  it: 'it',
  id: 'id',
  ru: 'ru',
  de: 'de',
  pl: 'pl',
  tr: 'tr',
  ar: 'ar',
  vi: 'vi',
  th: 'th',
  'zh-Hans': 'zh',
  'zh-Hant': 'zh-hk',
  ko: 'ko',
  ja: 'ja',
  uk: 'uk',
  ro: 'ro',
  hu: 'hu',
  bg: 'bg',
  el: 'el',
  hi: 'hi',
  fa: 'fa',
  ca: 'ca',
  he: 'he',
  cs: 'cs',
}

export const FROM_MANGADEX: ReadonlyMap<string, string> = new Map(
  Object.entries(TO_MANGADEX).map(([canonical, native]) => [native, canonical])
)
