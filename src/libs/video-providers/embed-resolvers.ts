/**
 * Turns embed-host page URLs into directly playable sources.
 *
 * @remarks
 * Ported from the Pigamer37 animeflv-stremio-addon (`lib/streamParsing.js`).
 * Only the hosts that serve a stream URL without IP binding or browser-only
 * tokens are supported: YourUpload, MP4Upload and Uqload. Every failure
 * (unknown host, HTTP error, network error, timeout, no video in the page)
 * resolves to `null`; this module never throws.
 */

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const HEADER_WHITELIST = new Set(['referer', 'origin', 'user-agent'])

type EmbedHost = 'yourupload' | 'mp4upload' | 'uqload'

/** Lower index = more reliable; unresolvable hosts sort last. */
const HOST_RELIABILITY: readonly EmbedHost[] = [
  'yourupload',
  'mp4upload',
  'uqload',
]

export interface ResolvedEmbed {
  readonly src: string
  readonly format: 'hls' | 'mp4'
  readonly headers: Record<string, string>
  readonly host: string
}

export interface ResolveEmbedOptions {
  readonly fetchImpl: typeof fetch
  readonly timeoutMs: number
  /** Referer sent when fetching the embed page itself. */
  readonly referer?: string
}

const detectHost = (url: URL): EmbedHost | null => {
  const hostname = url.hostname.toLowerCase()
  if (/(^|\.)yourupload\.com$/.test(hostname)) return 'yourupload'
  if (/(^|\.)mp4upload\.com$/.test(hostname)) return 'mp4upload'
  if (/(^|\.)uqload\d*\.[a-z]{2,}$/.test(hostname)) return 'uqload'
  return null
}

const parseUrl = (value: string): URL | null => {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

const whitelistHeaders = (
  headers: Record<string, string>
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) =>
      HEADER_WHITELIST.has(name.toLowerCase())
    )
  )

const toAbsolute = (value: string, base: URL): string | null => {
  const parsed = parseUrl(new URL(value, base).href)
  return parsed && /^https?:$/.test(parsed.protocol) ? parsed.href : null
}

const extractYourUpload = (html: string): string | null => {
  const tag = /<meta\b[^>]*property\s*=\s*["']og:video["'][^>]*>/i.exec(html)
  const content = tag ? /content\s*=\s*["']([^"']+)["']/i.exec(tag[0]) : null
  const value = content?.[1]
  return value && value !== '/embed/novideo.mp4' ? value : null
}

const extractMp4Upload = (html: string): string | null => {
  const video = /<video[^>]+src=["']([^"']+?\.mp4[^"']*)["']/i.exec(html)
  if (video?.[1]) return video[1]
  const script = /<script[\s\S]+?src:[\s\S]*?["']([^"']+?\.mp4)["']/i.exec(html)
  return script?.[1] ?? null
}

/** Decodes a Dean Edwards P.A.C.K.E.R. payload; `null` when not packed. */
const unpackPacker = (source: string): string | null => {
  const match =
    /\}\('((?:[^'\\]|\\.)*)',\s*(\d+),\s*(\d+),\s*'((?:[^'\\]|\\.)*)'\.split\('\|'\)/.exec(
      source
    )
  if (!match) return null
  const [, payload = '', radixText = '', countText = '', dictionary = ''] =
    match
  const radix = Number(radixText)
  const count = Number(countText)
  const words = dictionary.split('|')
  const encode = (index: number): string =>
    (index < radix ? '' : encode(Math.floor(index / radix))) +
    ((index %= radix) > 35
      ? String.fromCharCode(index + 29)
      : index.toString(36))
  const lookup = new Map<string, string>()
  for (let index = count - 1; index >= 0; index--) {
    lookup.set(encode(index), words[index] || encode(index))
  }
  return payload
    .replace(/\\'/g, "'")
    .replace(/\b\w+\b/g, (token) => lookup.get(token) ?? token)
}

const UQLOAD_SOURCE_PATTERNS = [
  /sources?\s*:\s*\[\s*["'](https?:\/\/[^"']+)["']/i,
  /sources?\s*:\s*\[\s*\{[^}]*(?:file|src)\s*:\s*["'](https?:\/\/[^"']+)["']/i,
]

const firstMatch = (
  text: string,
  patterns: readonly RegExp[]
): string | null => {
  for (const pattern of patterns) {
    const value = pattern.exec(text)?.[1]
    if (value) return value
  }
  return null
}

const extractUqload = (html: string): string | null => {
  const direct = firstMatch(html, UQLOAD_SOURCE_PATTERNS)
  if (direct) return direct
  for (const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    const unpacked = unpackPacker(script[1] ?? '')
    const value = unpacked && firstMatch(unpacked, UQLOAD_SOURCE_PATTERNS)
    if (value) return value
  }
  return null
}

const extractors: Readonly<Record<EmbedHost, (html: string) => string | null>> =
  {
    yourupload: extractYourUpload,
    mp4upload: extractMp4Upload,
    uqload: extractUqload,
  }

const playbackReferer = (host: EmbedHost, embed: URL): string => {
  if (host === 'yourupload') return 'https://yourupload.com'
  if (host === 'mp4upload') return 'https://a1.mp4upload.com'
  return `${embed.origin}/`
}

/** Resolves one embed URL, or `null` when it cannot be played directly. */
export const resolveEmbed = async (
  url: string,
  options: ResolveEmbedOptions
): Promise<ResolvedEmbed | null> => {
  try {
    const embed = parseUrl(url)
    if (!embed || !/^https?:$/.test(embed.protocol)) return null
    const host = detectHost(embed)
    if (!host) return null

    const response = await options.fetchImpl(embed.href, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        ...(options.referer ? { Referer: options.referer } : {}),
      },
      signal: AbortSignal.timeout(options.timeoutMs),
    })
    if (!response.ok) return null

    const raw = extractors[host](await response.text())
    if (!raw) return null
    const src = toAbsolute(raw, embed)
    if (!src) return null

    return {
      src,
      format: /\.m3u8(?:[?#]|$)/i.test(src) ? 'hls' : 'mp4',
      headers: whitelistHeaders({ Referer: playbackReferer(host, embed) }),
      host,
    }
  } catch {
    return null
  }
}

const reliabilityRank = (url: string): number => {
  const parsed = parseUrl(url)
  const host = parsed ? detectHost(parsed) : null
  return host ? HOST_RELIABILITY.indexOf(host) : HOST_RELIABILITY.length
}

/** Stable sort: resolvable hosts first, most reliable first, unknown last. */
export const orderEmbeds = (urls: readonly string[]): string[] =>
  urls
    .map((url, index) => ({ url, index, rank: reliabilityRank(url) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ url }) => url)
