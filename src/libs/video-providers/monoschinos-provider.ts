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

const DEFAULT_MONOSCHINOS_ORIGIN = 'https://monoschinos.st'
const DEFAULT_TIMEOUT_MS = 8_000
/** Ranks ahead of every video provider: better video quality and hardsubs. */
export const MONOSCHINOS_PRIORITY = 14
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface MonosChinosProviderOptions {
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

const stripHtmlText = (raw: string): string =>
  decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim()

const stripAudioSlugSuffix = (slug: string): string =>
  slug.replace(/-(?:sub-espanol|latino|castellano)$/i, '')

const buildEpisodeUrls = (
  origin: string,
  slug: string,
  episodeNumber: number
): readonly string[] => {
  const stripped = stripAudioSlugSuffix(slug)
  if (stripped && stripped !== slug) {
    return [
      `${origin}/ver/${stripped}-episodio-${episodeNumber}`,
      `${origin}/ver/${slug}-episodio-${episodeNumber}`,
    ]
  }
  return [`${origin}/ver/${slug}-episodio-${episodeNumber}`]
}

const extractSearchCandidates = (html: string): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  for (const match of html.matchAll(
    /<a\b([^>]*\bhref=["'][^"']*\/anime\/([^"'/?#]+)\/?["'][^>]*)>([\s\S]*?)<\/a>/gi
  )) {
    const attrs = match[1] ?? ''
    const slug = match[2]?.trim()
    const inner = match[3] ?? ''
    if (!slug) continue

    const h3 = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(inner)?.[1]
    const h2 = /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(inner)?.[1]
    const attrTitle = /\btitle=["']([^"']+)["']/i.exec(attrs)?.[1]
    const title = stripHtmlText(h3 ?? h2 ?? attrTitle ?? inner)
    if (!title) continue
    const yearText = /<span\b[^>]*>\s*((?:19|20)\d{2})\s*<\/span>/i.exec(
      inner
    )?.[1]
    const year = yearText ? Number(yearText) : null
    candidates.push({ slug, title, year })
  }
  return candidates
}

/** Extracts base64 `data-player` embed URLs with `<iframe src>` fallback. */
const extractEmbedUrls = (html: string): string[] => {
  const seen = new Set<string>()
  for (const match of html.matchAll(
    /data-player=["']([A-Za-z0-9+/=]+)["']/gi
  )) {
    const encoded = match[1]
    if (!encoded) continue
    try {
      const decoded = decodeHtmlEntities(
        Buffer.from(encoded, 'base64').toString('utf8')
      ).trim()
      if (isHttpUrl(decoded)) seen.add(decoded)
    } catch {
      // Ignore malformed base64 entries
    }
  }

  if (seen.size === 0) {
    for (const iframe of html.matchAll(
      /<iframe\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["']/gi
    )) {
      const url = decodeHtmlEntities(iframe[1] ?? '').trim()
      if (isHttpUrl(url)) seen.add(url)
    }
  }

  return [...seen]
}

export class MonosChinosProvider implements VideoSourceProvider {
  readonly id = 'monoschinos' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(options: MonosChinosProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_MONOSCHINOS_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('monoschinos')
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

  private searchUrl(query: string): string {
    return `${this.origin}/buscar?q=${encodeURIComponent(query)}`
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
        year: lookup.year,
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

      for (const embedUrl of orderEmbeds(extractEmbedUrls(html))) {
        const resolved = await resolveEmbed(embedUrl, {
          fetchImpl: this.embedFetchImpl,
          timeoutMs: this.timeoutMs,
          referer: episodeUrl,
        })
        if (resolved === null) continue
        return {
          sources: [
            {
              provider: 'monoschinos',
              serverName: 'MonosChinos (SUB ES)',
              audio: 'sub',
              format: resolved.format,
              quality: null,
              src: resolved.src,
              headers:
                Object.keys(resolved.headers).length > 0
                  ? resolved.headers
                  : null,
              priority: MONOSCHINOS_PRIORITY,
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
