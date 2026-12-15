/**
 * User-Agent selection for the metadata APIs.
 *
 * MangaUpdates throttles by User-Agent across every IP, so its requests use a
 * browser User-Agent that stays fixed per proxy, in backfills and in the
 * regular refresh (maintainer decision, 2026-12-15, accepting the risk of a
 * block). `MANGA_METADATA_ROTATE_UA=0` goes back to the identifying name.
 * Per-IP rate limits and `retry_after` cooldowns still apply, and every other
 * host always gets the identifying name.
 */
export const IDENTIFYING_USER_AGENT = 'anidev-metadata/1.0'

const BROWSERS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
] as const

const ROTATED_HOSTS = new Set(['api.mangaupdates.com'])

const hashOf = (text: string): number => {
  let hash = 0
  for (let i = 0; i < text.length; i++)
    hash = (hash * 31 + text.charCodeAt(i)) | 0
  return Math.abs(hash)
}

/** The User-Agent for a request to `host` through `proxyKey`. */
export const userAgentFor = (
  host: string,
  proxyKey: string,
  rotate = process.env.MANGA_METADATA_ROTATE_UA !== '0'
): string =>
  rotate && ROTATED_HOSTS.has(host)
    ? BROWSERS[hashOf(proxyKey) % BROWSERS.length]!
    : IDENTIFYING_USER_AGENT
