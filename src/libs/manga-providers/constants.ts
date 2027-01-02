/** Per-provider budget; one search plus a chapter listing fits well inside. */
export const DEFAULT_MANGA_PROVIDER_DEADLINE_MS = 12_000

export const MANGA_FETCH_TIMEOUT_MS = 10_000

/** Languages resolved when the request does not name any. */
export const SUPPORTED_MANGA_LANGUAGES = [
  'en',
  'es',
  'es-419',
  'pt-BR',
  'fr',
  'it',
  'id',
  'ru',
  'de',
  'pl',
  'tr',
  'ar',
  'vi',
  'th',
  'zh-Hans',
  'zh-Hant',
  'ko',
  'ja',
  'uk',
  'ro',
  'hu',
  'bg',
  'el',
  'hi',
  'fa',
  'ca',
  'he',
  'cs',
] as const

/** Source priority used for providers outside a language's chain. */
export const UNRANKED_PRIORITY = 100
export const PRIORITY_STEP = 10

/**
 * Provider preference per canonical language (S7), best first. Ids of
 * providers that are not implemented yet are placeholders for the backlog.
 */
export const MANGA_PROVIDER_CHAIN: Readonly<Record<string, readonly string[]>> =
  {
    en: [
      'weebcentral',
      'mangadex',
      'mangapill',
      'mangakatana',
      'novelbin',
      'novelfull',
      'novelfullcom',
      'readnovelfull',
      'freewebnovel',
      'lightnovelheaven',
    ],
    es: ['manhwaweb', 'olympus', 'mangadex', 'inmanga', 'tunovelaligera'],
    'es-419': ['mangadex'],
    'pt-BR': ['mangalivre', 'mangadex', 'mangaflix', 'novelmania', 'tsundoku'],
    fr: [
      'mangadex',
      'animesama',
      'scanvf',
      'fmteam',
      'chireads',
      'xiaowaz',
    ],
    it: ['mangaworld', 'mangadex'],
    id: ['kiryuu', 'komiku', 'mangadex', 'wbnovel'],
    // MangaLib + Remanga back up MangaDex for ru; RanobeLib handles text light novels.
    ru: ['mangalib', 'remanga', 'mangadex', 'ranobelib'],
    de: ['mangadex'],
    pl: ['mangadex'],
    tr: ['mangadex', 'turkcelightnovels'],
    ar: ['fareeqx', 'mangadex', 'rewayatclub'],
    vi: ['mangadex'],
    th: ['gomanga', 'mangadex', 'novellucky'],
    'zh-Hans': ['mangadex', 'quanben'],
    'zh-Hant': ['mangadex'],
    ko: ['mangadex'],
    ja: ['mangadex', 'syosetu', 'kakuyomu'],
    uk: ['mangadex', 'bakainua'],
    ro: ['mangadex'],
    hu: ['mangadex'],
    bg: ['mangadex'],
    el: ['mangadex'],
    hi: ['mangadex'],
    fa: ['mangadex'],
    ca: ['mangadex'],
    he: ['mangadex'],
    cs: ['mangadex'],
  }

/** `manga_chapter.number` is numeric(8,2). */
export const MAX_CHAPTER_NUMBER = 999_999.99

/** An honest UA: a browser UA gets a challenge from the MangaDex API. */
export const MANGADEX_USER_AGENT =
  'anidev-manga-resolver/1.0 (+https://anidev.app)'
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
