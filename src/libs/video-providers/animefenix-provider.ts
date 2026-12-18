import { orderEmbeds, resolveEmbed } from './embed-resolvers.js'
import { createRoutedFetch } from './provider-routes.js'
import { spanishSourceLanguages } from './source-languages.js'
import {
  type SlugCandidate,
  decodeHtmlEntities,
  pickSeries,
} from './spanish-slug-match.js'
import type {
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_ANIMEFENIX_ORIGIN = 'https://ww1.animefenix.vip'
const DEFAULT_TIMEOUT_MS = 8_000
export const ANIMEFENIX_PRIORITY = 23
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface AnimeFenixProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const isHttpUrl = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (trimmed === '') return false
  try {
    const { protocol } = new URL(trimmed)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

const extractSlugFromHref = (href: string): string | null => {
  const cleaned = decodeHtmlEntities(href).trim()
  if (cleaned === '' || /^(?:javascript|mailto|tel):/i.test(cleaned)) {
    return null
  }

  let pathname: string
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      pathname = new URL(cleaned).pathname
    } catch {
      return null
    }
  } else if (cleaned.startsWith('/') || cleaned.startsWith('./')) {
    try {
      pathname = new URL(cleaned, 'https://placeholder.invalid/').pathname
    } catch {
      return null
    }
  } else {
    return null
  }

  const segments = pathname
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
  if (segments.length === 0) return null

  const first = segments[0]?.toLowerCase()
  if (first === 'animes' || first === 'ver') return null

  if (segments.length === 1) return segments[0] ?? null
  if (segments.length === 2 && first === 'anime') return segments[1] ?? null
  return null
}

const extractSearchCandidates = (html: string): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  for (const item of html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)) {
    const block = item[1] ?? ''
    let slug: string | null = null
    for (const hrefMatch of block.matchAll(/href=["']([^"']+)["']/gi)) {
      const candidateSlug = extractSlugFromHref(hrefMatch[1] ?? '')
      if (candidateSlug !== null) {
        slug = candidateSlug
        break
      }
    }
    if (slug === null) continue

    const h3Title = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(block)?.[1]
    const anchorTitle = /<a\b[^>]*\btitle=["']([^"']+)["']/i.exec(block)?.[1]
    const rawTitle = h3Title ?? anchorTitle
    if (!rawTitle) continue

    const title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (!title) continue

    const yearText = /<u\b[^>]*>\s*((?:19|20)\d{2})\s*<\/u>/i.exec(block)?.[1]
    const year = yearText ? Number(yearText) : null
    candidates.push({ slug, title, year })
  }
  return candidates
}

const decodeHex = (hex: string): string => {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return ''
  }
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return new TextDecoder().decode(bytes)
}

const extractDataEncrypt = (html: string): string | null =>
  /\bdata-encrypt=["']([0-9a-fA-F]+)["']/i.exec(html)?.[1] ?? null

const extractHexEncryptedEmbeds = (html: string, origin: string): string[] => {
  const seen = new Set<string>()
  for (const match of html.matchAll(/\bencrypt=["']([0-9a-fA-F]+)["']/gi)) {
    const decoded = decodeHex(match[1] ?? '')
    if (!decoded) continue
    const resolved = unwrapEmbedUrl(decoded, origin)
    if (resolved !== null) seen.add(resolved)
  }
  return [...seen]
}

const buildEpisodeUrls = (
  origin: string,
  slug: string,
  episodeNumber: number
): readonly string[] => {
  const coded = /^(.+)-([A-Za-z0-9]{4})$/.exec(slug)
  if (coded?.[1] && coded[2] && /[A-Z]/.test(coded[2])) {
    return [
      `${origin}/ver/${coded[1]}-${episodeNumber}-${coded[2]}`,
      `${origin}/ver/${slug}-${episodeNumber}`,
    ]
  }
  return [`${origin}/ver/${slug}-${episodeNumber}`]
}

const unescapeJsString = (value: string): string =>
  decodeHtmlEntities(
    value.replace(/\\\//g, '/').replace(/\\"/g, '"').replace(/\\'/g, "'")
  )

const unwrapEmbedUrl = (raw: string, origin: string): string | null => {
  const cleaned = unescapeJsString(raw).trim()
  if (cleaned === '') return null

  let originHost: string
  try {
    originHost = new URL(origin).origin
  } catch {
    originHost = origin
  }

  let parsed: URL
  try {
    parsed = new URL(cleaned, `${origin}/`)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null

  const isInternal = parsed.origin === originHost
  const isRedirectorPath =
    /(?:^|\/)(?:redirect\.php|stream\/[^/]+\.php)$/i.test(parsed.pathname)

  if (isInternal || isRedirectorPath) {
    const target =
      parsed.searchParams.get('url') ?? parsed.searchParams.get('link')
    if (target !== null && isHttpUrl(target)) {
      const trimmedTarget = target.trim()
      try {
        if (new URL(trimmedTarget).origin !== originHost) return trimmedTarget
      } catch {
        return null
      }
    }
    if (isInternal) return null
  }

  return parsed.href
}

/** Extracts embed URLs from `tabsArray[...]` assignments and `<iframe src>` tags. */
const extractEmbedUrls = (html: string, origin: string): string[] => {
  const seen = new Set<string>()
  const addRaw = (raw: string) => {
    const resolved = unwrapEmbedUrl(raw, origin)
    if (resolved !== null) seen.add(resolved)
  }

  for (const match of html.matchAll(
    /tabsArray\s*\[\s*['"]?[^\]'"]+['"]?\s*\]\s*=\s*(['"])((?:\\.|(?!\1)[\s\S])*?)\1/gi
  )) {
    const snippet = unescapeJsString(match[2] ?? '')
    for (const iframe of snippet.matchAll(
      /<iframe\b[^>]*\bsrc=["']([^"']+)["']/gi
    )) {
      addRaw(iframe[1] ?? '')
    }
  }

  for (const iframe of html.matchAll(
    /<iframe\b[^>]*\bsrc=["']([^"']+)["']/gi
  )) {
    addRaw(iframe[1] ?? '')
  }

  return [...seen]
}

export class AnimeFenixProvider implements VideoSourceProvider {
  readonly id = 'animefenix' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(options: AnimeFenixProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIMEFENIX_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('animefenix')
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(
    url: string,
    referer?: string
  ): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          ...(referer ? { Referer: referer } : {}),
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  private async postForm(
    url: string,
    body: string,
    referer: string
  ): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'X-Requested-With': 'XMLHttpRequest',
          Referer: referer,
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  private searchUrl(query: string): string {
    return `${this.origin}/animes?buscar=${encodeURIComponent(query)}`
  }

  private async resolveSlug(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey =
      lookup.anilistId != null && lookup.anilistId > 0
        ? `anilist:${lookup.anilistId}`
        : lookup.malId != null && lookup.malId > 0
          ? `mal:${lookup.malId}`
          : `title:${title.toLowerCase()}`
    const cached = this.slugCache.get(cacheKey)
    if (cached !== undefined) return cached

    const queries = [title]
    for (const synonym of lookup.synonyms ?? []) {
      if (queries.length > MAX_FALLBACK_SYNONYM_QUERIES) break
      const trimmed = synonym.trim()
      if (trimmed && hasLatinCharacters(trimmed) && !queries.includes(trimmed))
        queries.push(trimmed)
    }

    for (const query of queries) {
      const html = await this.fetchText(this.searchUrl(query))
      if (html === null) continue
      const slug = pickSeries(extractSearchCandidates(html), {
        title: lookup.title,
        synonyms: lookup.synonyms,
      })
      if (slug !== null) {
        this.slugCache.set(cacheKey, slug)
        return slug
      }
    }
    return null
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      if (
        lookup.preferredAudio !== undefined &&
        !lookup.preferredAudio.includes('sub')
      ) {
        return EMPTY_RESULT
      }

      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const slug = await this.resolveSlug(lookup, title)
      if (slug === null) return EMPTY_RESULT

      let episodeUrl: string | null = null
      let html: string | null = null
      for (const candidateUrl of buildEpisodeUrls(
        this.origin,
        slug,
        lookup.episodeNumber
      )) {
        const text = await this.fetchText(candidateUrl)
        if (text !== null) {
          episodeUrl = candidateUrl
          html = text
          break
        }
      }
      if (episodeUrl === null || html === null) return EMPTY_RESULT

      const embedSet = new Set<string>()
      const dataEncrypt = extractDataEncrypt(html)
      if (dataEncrypt !== null) {
        const optHtml = await this.postForm(
          `${this.origin}/fnx`,
          `acc=opt&i=${encodeURIComponent(dataEncrypt)}`,
          episodeUrl
        )
        if (optHtml !== null) {
          for (const url of extractHexEncryptedEmbeds(optHtml, this.origin)) {
            embedSet.add(url)
          }
        }
      }

      for (const url of extractHexEncryptedEmbeds(html, this.origin)) {
        embedSet.add(url)
      }
      for (const url of extractEmbedUrls(html, this.origin)) {
        embedSet.add(url)
      }

      for (const embedUrl of orderEmbeds([...embedSet])) {
        const resolved = await resolveEmbed(embedUrl, {
          fetchImpl: this.embedFetchImpl,
          timeoutMs: this.timeoutMs,
          referer: episodeUrl,
        })
        if (resolved === null) continue
        return {
          sources: [
            {
              provider: 'animefenix',
              serverName: 'AnimeFenix (SUB ES)',
              audio: 'sub',
              format: resolved.format,
              quality: null,
              src: resolved.src,
              headers:
                Object.keys(resolved.headers).length > 0
                  ? resolved.headers
                  : null,
              priority: ANIMEFENIX_PRIORITY,
              ...spanishSourceLanguages('sub', 'es-419'),
            },
          ],
          subtitles: [],
        }
      }
      return EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
