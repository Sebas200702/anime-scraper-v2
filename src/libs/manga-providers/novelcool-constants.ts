export const NOVELCOOL_ID = 'novelcool'
export const NOVELCOOL_DOMAIN = 'novelcool.com'

/** Canonical language -> NovelCool subdomain (only those verified to list chapters). */
export const NOVELCOOL_HOSTS: Readonly<Record<string, string>> = {
  en: 'www',
  es: 'es',
  'pt-BR': 'br',
  fr: 'fr',
  it: 'it',
  de: 'de',
}

/** At least ~1 req/s per host. */
export const NOVELCOOL_MIN_INTERVAL_MS = 1100
export const NOVELCOOL_MAX_SEARCH_TITLES = 2
/** NovelCool serves up to 10 images per reader request (`<id>-10-<batch>.html`). */
export const NOVELCOOL_IMAGES_PER_REQUEST = 10
export const NOVELCOOL_MAX_BATCHES = 15

const DISABLED_VALUES = new Set(['0', 'false', 'off', 'no'])

/** Kill switch: `MANGA_NOVELCOOL_ENABLED=0|false|off|no` disables it; default on. */
export const isNovelCoolEnabled = (
  env: Record<string, string | undefined> = process.env
): boolean =>
  !DISABLED_VALUES.has(env.MANGA_NOVELCOOL_ENABLED?.trim().toLowerCase() ?? '')

export const novelCoolOrigin = (subdomain: string): string =>
  `https://${subdomain}.${NOVELCOOL_DOMAIN}`
