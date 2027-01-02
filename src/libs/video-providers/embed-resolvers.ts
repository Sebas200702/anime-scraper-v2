/**
 * Turns embed-host page URLs into directly playable sources.
 *
 * @remarks
 * Ported from the Pigamer37 animeflv-stremio-addon (`lib/streamParsing.js`).
 * Supports nine embed hosts, ranked with non-IP-bound hosts first and
 * IP-bound hosts last: YourUpload, MP4Upload, Ok.ru, Sendvid, Sibnet, Kwik,
 * Uqload, VOE, and DoodStream (including mirrors). Every failure (unknown
 * host, HTTP error, network error, timeout, no video in the page) resolves to
 * `null`; this module never throws.
 */

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const HEADER_WHITELIST = new Set(['referer', 'origin', 'user-agent'])

type EmbedHost =
  | 'yourupload'
  | 'mp4upload'
  | 'okru'
  | 'sendvid'
  | 'sibnet'
  | 'kwik'
  | 'uqload'
  | 'vidmoly'
  | 'voe'
  | 'dood'

/** Lower index = more reliable; non-IP-bound hosts first, IP-bound last. */
const HOST_RELIABILITY: readonly EmbedHost[] = [
  'yourupload',
  'mp4upload',
  'okru',
  'sendvid',
  'sibnet',
  'kwik',
  'uqload',
  'vidmoly',
  'voe',
  'dood',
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

interface ExtractorContext {
  readonly embed: URL
  readonly fetchImpl: typeof fetch
  readonly timeoutMs: number
}

type EmbedExtractor = (
  html: string,
  ctx: ExtractorContext
) => string | null | Promise<string | null>

const detectHost = (url: URL): EmbedHost | null => {
  const hostname = url.hostname.toLowerCase()
  if (/(^|\.)yourupload\.com$/.test(hostname)) return 'yourupload'
  if (/(^|\.)mp4upload\.com$/.test(hostname)) return 'mp4upload'
  if (/(^|\.)(ok|odnoklassniki)\.ru$/.test(hostname)) return 'okru'
  if (/(^|\.)sendvid\.com$/.test(hostname)) return 'sendvid'
  if (
    /(^|\.)video\.sibnet\.ru$/.test(hostname) ||
    /(^|\.)sibnet\.ru$/.test(hostname)
  ) {
    return 'sibnet'
  }
  if (/(^|\.)kwik\.(si|cx|link)$/.test(hostname)) return 'kwik'
  if (/(^|\.)uqload\d*\.[a-z]{2,}$/.test(hostname)) return 'uqload'
  if (/(^|\.)vidmoly\.(?:to|net|me|biz)$/.test(hostname)) return 'vidmoly'
  if (
    /(^|\.)voe\.sx$/.test(hostname) ||
    /(^|\.)voe-unblock\.[a-z]{2,}$/.test(hostname) ||
    /(^|\.)(reputationsheriffkennethsand|markstyleall|mikaylaarealike|jilliandescribecompany|derricknationtop)\.com$/.test(
      hostname
    )
  ) {
    return 'voe'
  }
  if (
    /(^|\.)dood\.(la|ws|to|sh|so|pm|wf|re|watch|li|yt)$/.test(hostname) ||
    /(^|\.)doodstream\.(com|co)$/.test(hostname) ||
    /(^|\.)(d0000?d|ds2play|d0o0d|bysekoze)\.com$/.test(hostname)
  ) {
    return 'dood'
  }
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

const HTML_ENTITIES: Readonly<Record<string, string>> = {
  '&quot;': '"',
  '&amp;': '&',
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
}

const decodeHtmlEntities = (value: string): string =>
  value.replace(
    /&(?:quot|amp|#39|lt|gt);/g,
    (entity) => HTML_ENTITIES[entity] ?? entity
  )

const OKRU_QUALITY_ORDER = ['full', 'hd', 'sd', 'low', 'mobile'] as const

interface OkruMetadata {
  readonly hlsManifestUrl?: unknown
  readonly ondemandHls?: unknown
  readonly videos?: ReadonlyArray<{
    readonly name?: unknown
    readonly url?: unknown
  }>
}

const extractOkru = (html: string): string | null => {
  const match = /data-options\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(html)
  const encoded = match?.[1] ?? match?.[2]
  if (!encoded) return null

  const options = JSON.parse(decodeHtmlEntities(encoded)) as {
    readonly flashvars?: { readonly metadata?: unknown }
  }
  const rawMetadata = options.flashvars?.metadata
  if (typeof rawMetadata !== 'string') return null

  const metadata = JSON.parse(rawMetadata) as OkruMetadata
  if (
    typeof metadata.hlsManifestUrl === 'string' &&
    metadata.hlsManifestUrl.length > 0
  ) {
    return metadata.hlsManifestUrl
  }
  if (
    typeof metadata.ondemandHls === 'string' &&
    metadata.ondemandHls.length > 0
  ) {
    return metadata.ondemandHls
  }

  const videos = Array.isArray(metadata.videos) ? metadata.videos : []
  for (const quality of OKRU_QUALITY_ORDER) {
    const found = videos.find(
      (video) =>
        typeof video.name === 'string' &&
        video.name.toLowerCase() === quality &&
        typeof video.url === 'string' &&
        video.url.length > 0
    )
    if (found && typeof found.url === 'string') return found.url
  }

  const fallback = videos.find(
    (video) => typeof video.url === 'string' && video.url.length > 0
  )
  return fallback && typeof fallback.url === 'string' ? fallback.url : null
}

const SENDVID_SOURCE_PATTERNS = [
  /<source[^>]+src=["']([^"']+)["']/i,
  /var\s+video_source\s*=\s*["']([^"']+)["']/i,
]

const extractSendvid = (html: string): string | null =>
  firstMatch(html, SENDVID_SOURCE_PATTERNS)

const extractSibnet = (html: string): string | null =>
  /player\.src\(\[\{\s*src\s*:\s*["']([^"']+)["']/i.exec(html)?.[1] ?? null

const KWIK_DIRECT_PATTERN = /(https?:\/\/[^"'\s]+\.m3u8[^"'\s]*)/i

const KWIK_UNPACKED_PATTERNS = [
  /const\s+source\s*=\s*['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i,
  KWIK_DIRECT_PATTERN,
]

const extractKwik = (html: string): string | null => {
  const direct = KWIK_DIRECT_PATTERN.exec(html)?.[1]
  if (direct) return direct
  for (const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    const unpacked = unpackPacker(script[1] ?? '')
    const value = unpacked && firstMatch(unpacked, KWIK_UNPACKED_PATTERNS)
    if (value) return value
  }
  return null
}

const VOE_SOURCE_PATTERNS = [
  /'hls'\s*:\s*['"]([^'"]+)['"]/i,
  /"hls"\s*:\s*"([^"]+)"/i,
  /'mp4'\s*:\s*['"]([^'"]+)['"]/i,
  /"mp4"\s*:\s*"([^"]+)"/i,
]

const VOE_JUNK_PATTERNS = ['@$', '^^', '~@', '%?', '*~', '!!', '#&']

const rot13 = (input: string): string =>
  input.replace(/[a-zA-Z]/g, (ch) => {
    const base = ch <= 'Z' ? 65 : 97
    return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base)
  })

/** Decodes VOE's obfuscated `<script type="application/json">` payload (no eval). */
const decodeVoePayload = (encoded: string): string | null => {
  try {
    let step = rot13(encoded)
    for (const token of VOE_JUNK_PATTERNS) {
      step = step.split(token).join('')
    }
    step = step.replace(/_/g, '')
    const shifted = atob(step)
      .split('')
      .map((ch) => String.fromCharCode(ch.charCodeAt(0) - 3))
      .reverse()
      .join('')
    const parsed = JSON.parse(atob(shifted)) as {
      readonly source?: unknown
      readonly direct_access_url?: unknown
    }
    if (
      typeof parsed.source === 'string' &&
      /^https?:\/\//i.test(parsed.source)
    ) {
      return parsed.source
    }
    if (
      typeof parsed.direct_access_url === 'string' &&
      /^https?:\/\//i.test(parsed.direct_access_url)
    ) {
      return parsed.direct_access_url
    }
    return null
  } catch {
    return null
  }
}

const extractVoe = async (
  html: string,
  ctx: ExtractorContext
): Promise<string | null> => {
  let body = html
  const redirect =
    /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i.exec(html)?.[1]
  if (redirect) {
    const response = await ctx.fetchImpl(redirect, {
      headers: { 'User-Agent': BROWSER_USER_AGENT },
      signal: AbortSignal.timeout(ctx.timeoutMs),
    })
    if (!response.ok) return null
    body = await response.text()
  }

  for (const script of body.matchAll(
    /<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi
  )) {
    try {
      const arr = JSON.parse((script[1] ?? '').trim()) as unknown
      if (Array.isArray(arr) && typeof arr[0] === 'string') {
        const decoded = decodeVoePayload(arr[0])
        if (decoded) return decoded
      }
    } catch {
      // Try next script block.
    }
  }

  const direct = firstMatch(body, VOE_SOURCE_PATTERNS)
  if (direct) return direct

  for (const match of body.matchAll(/atob\(['"]([A-Za-z0-9+/=]+)['"]\)/g)) {
    const encoded = match[1]
    if (!encoded) continue
    try {
      const decoded = atob(encoded).trim()
      if (/^https?:\/\//i.test(decoded)) return decoded
    } catch {
      // Ignore invalid base64 candidates and try the next match.
    }
  }
  return null
}

const ALPHANUM =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

const randomAlphaNum = (length: number): string => {
  let result = ''
  for (let i = 0; i < length; i++) {
    result += ALPHANUM[Math.floor(Math.random() * ALPHANUM.length)]
  }
  return result
}

const extractDood = async (
  html: string,
  ctx: ExtractorContext
): Promise<string | null> => {
  const passMd5 = /(\/pass_md5\/[^'"]+)/.exec(html)?.[1]
  const token = /token=([^&'"]+)/.exec(html)?.[1]
  if (!passMd5 || !token) return null

  const response = await ctx.fetchImpl(`${ctx.embed.origin}${passMd5}`, {
    headers: {
      Referer: ctx.embed.href,
      'User-Agent': BROWSER_USER_AGENT,
    },
    signal: AbortSignal.timeout(ctx.timeoutMs),
  })
  if (!response.ok) return null

  const prefix = (await response.text()).trim()
  if (!/^https?:\/\//i.test(prefix)) return null

  return `${prefix}${randomAlphaNum(10)}?token=${token}&expiry=${Date.now()}`
}

const extractVidmoly: EmbedExtractor = (html) => {
  const unescaped = html.replace(/\\\//g, '/')
  return (
    /(https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)/i.exec(unescaped)?.[1] ?? null
  )
}

const extractors: Readonly<Record<EmbedHost, EmbedExtractor>> = {
  yourupload: extractYourUpload,
  mp4upload: extractMp4Upload,
  okru: extractOkru,
  sendvid: extractSendvid,
  sibnet: extractSibnet,
  kwik: extractKwik,
  uqload: extractUqload,
  vidmoly: extractVidmoly,
  voe: extractVoe,
  dood: extractDood,
}

const playbackReferer = (host: EmbedHost, embed: URL): string => {
  if (host === 'yourupload') return 'https://yourupload.com'
  if (host === 'mp4upload') return 'https://a1.mp4upload.com'
  if (host === 'okru') return 'https://ok.ru/'
  if (host === 'sendvid') return 'https://sendvid.com/'
  if (host === 'sibnet') return 'https://video.sibnet.ru/'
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

    const raw = await extractors[host](await response.text(), {
      embed,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    })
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
