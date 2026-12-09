import { createProviderFetch } from './provider-proxy.js'
import type {
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_JKANIME_ORIGIN = 'https://jkanime.net'
const DEFAULT_TIMEOUT_MS = 8_000
const JKANIME_PRIORITY = 30
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const EMPTY_RESULT: VideoProviderResult = {
  sources: [],
  subtitles: [],
}

const RESERVED_SLUGS = new Set([
  'buscar',
  'directorio',
  'horario',
  'top',
  'usuario',
  'login',
  'register',
  'jkplayer',
])

export interface JkAnimeProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const decodeHtmlEntities = (text: string): string =>
  text
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")

const normalizeTitle = (raw: string): string =>
  decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const extractSearchCandidates = (
  html: string,
  origin: string
): Array<{ slug: string; title: string }> => {
  const escapedOrigin = escapeRegExp(origin)
  const anchorRegex = new RegExp(
    `<a\\b[^>]*href=["']${escapedOrigin}/([^/"'?#]+)/?["'][^>]*>([\\s\\S]*?)</a>`,
    'gi'
  )

  const candidates: Array<{ slug: string; title: string }> = []
  for (const match of html.matchAll(anchorRegex)) {
    const slug = match[1]?.trim() ?? ''
    const rawTitle = match[2] ?? ''
    if (!slug || RESERVED_SLUGS.has(slug.toLowerCase())) continue
    candidates.push({ slug, title: rawTitle })
  }
  return candidates
}

const extractJkPlayerIframeUrls = (html: string, origin: string): string[] => {
  const umUrls: string[] = []
  const umvUrls: string[] = []
  const seen = new Set<string>()

  const videoAssignRegex = /video\[\d+\]\s*=\s*(['"])([\s\S]*?)\1/gi
  const iframeSrcRegex = /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i

  for (const match of html.matchAll(videoAssignRegex)) {
    const snippet = (match[2] ?? '').replace(/\\\//g, '/')
    const iframeMatch = snippet.match(iframeSrcRegex)
    const rawSrc = iframeMatch?.[1]?.trim()
    if (!rawSrc) continue

    let resolvedUrl: URL
    try {
      resolvedUrl = new URL(rawSrc, `${origin}/`)
    } catch {
      continue
    }

    const href = resolvedUrl.toString()
    if (seen.has(href)) continue

    const pathname = resolvedUrl.pathname.toLowerCase()
    if (pathname === '/jkplayer/um' || pathname.startsWith('/jkplayer/um/')) {
      seen.add(href)
      umUrls.push(href)
    } else if (
      pathname === '/jkplayer/umv' ||
      pathname.startsWith('/jkplayer/umv/')
    ) {
      seen.add(href)
      umvUrls.push(href)
    }
  }

  return [...umUrls, ...umvUrls]
}

const extractM3u8Url = (html: string): string | null => {
  const unescaped = html.replace(/\\\//g, '/')
  const match = unescaped.match(/https?:\/\/[^"'\\\s]+\.m3u8[^"'\\\s]*/i)
  return match?.[0] ?? null
}

export class JkAnimeProvider implements VideoSourceProvider {
  readonly id = 'jkanime' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(options: JkAnimeProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_JKANIME_ORIGIN).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? createProviderFetch()
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(
    url: string,
    extraHeaders: Record<string, string> = {}
  ): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          ...extraHeaders,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  async resolveSlug(
    title: string,
    cacheKey?: string,
    synonyms?: readonly string[]
  ): Promise<string | null> {
    const trimmedTitle = title.trim()
    const targetNormalized = normalizeTitle(trimmedTitle)

    const targetNormalizedSet = new Set<string>()
    if (targetNormalized) {
      targetNormalizedSet.add(targetNormalized)
    }
    for (const synonym of synonyms ?? []) {
      const normalizedSynonym = normalizeTitle(synonym)
      if (normalizedSynonym) {
        targetNormalizedSet.add(normalizedSynonym)
      }
    }

    if (targetNormalizedSet.size === 0) return null

    const resolvedCacheKey =
      cacheKey ?? (targetNormalized || Array.from(targetNormalizedSet)[0])
    if (!resolvedCacheKey) return null

    const cached = this.slugCache.get(resolvedCacheKey)
    if (cached !== undefined) {
      return cached
    }

    const searchQueries: string[] = []
    const seenQueryNorms = new Set<string>()
    if (trimmedTitle && targetNormalized) {
      searchQueries.push(trimmedTitle)
      seenQueryNorms.add(targetNormalized)
    }

    let fallbackCount = 0
    for (const synonym of synonyms ?? []) {
      if (fallbackCount >= MAX_FALLBACK_SYNONYM_QUERIES) break
      const trimmedSynonym = synonym.trim()
      if (!trimmedSynonym || !hasLatinCharacters(trimmedSynonym)) continue
      const normalizedSynonym = normalizeTitle(trimmedSynonym)
      if (!normalizedSynonym || seenQueryNorms.has(normalizedSynonym)) continue
      seenQueryNorms.add(normalizedSynonym)
      searchQueries.push(trimmedSynonym)
      fallbackCount += 1
    }

    for (const rawQuery of searchQueries) {
      const query = rawQuery.replace(/\s+/g, '_')
      const searchUrl = `${this.origin}/buscar/${encodeURIComponent(query)}/`
      const searchHtml = await this.fetchText(searchUrl)
      if (searchHtml === null) continue

      const candidates = extractSearchCandidates(searchHtml, this.origin)
      for (const candidate of candidates) {
        if (targetNormalizedSet.has(normalizeTitle(candidate.title))) {
          this.slugCache.set(resolvedCacheKey, candidate.slug)
          return candidate.slug
        }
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
        lookup.synonyms?.find((s) => s.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const cacheKey =
        lookup.anilistId !== undefined &&
        lookup.anilistId !== null &&
        lookup.anilistId > 0
          ? `anilist:${lookup.anilistId}`
          : lookup.malId !== undefined &&
              lookup.malId !== null &&
              lookup.malId > 0
            ? `mal:${lookup.malId}`
            : undefined

      const slug = await this.resolveSlug(title, cacheKey, lookup.synonyms)
      if (slug === null) return EMPTY_RESULT

      const episodeUrl = `${this.origin}/${slug}/${lookup.episodeNumber}/`
      const episodeHtml = await this.fetchText(episodeUrl)
      if (episodeHtml === null) return EMPTY_RESULT

      const iframeUrls = extractJkPlayerIframeUrls(episodeHtml, this.origin)
      for (const iframeUrl of iframeUrls) {
        const iframeHtml = await this.fetchText(iframeUrl, {
          Referer: episodeUrl,
        })
        if (iframeHtml === null) continue

        const m3u8Url = extractM3u8Url(iframeHtml)
        if (m3u8Url !== null) {
          return {
            sources: [
              {
                provider: 'jkanime',
                serverName: 'Desu (ES)',
                audio: 'sub',
                format: 'hls',
                quality: null,
                src: m3u8Url,
                headers: {
                  Referer: `${this.origin}/`,
                  Origin: this.origin,
                },
                priority: JKANIME_PRIORITY,
              },
            ],
            subtitles: [],
          }
        }
      }

      return EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
