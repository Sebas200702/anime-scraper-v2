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

const DEFAULT_ANIMEFLV_ORIGIN = 'https://www3.animeflv.net'
const DEFAULT_TIMEOUT_MS = 8_000
export const ANIMEFLV_PRIORITY = 21
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface AnimeFlvProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface AnimeFlvVideoEntry {
  readonly server?: unknown
  readonly title?: unknown
  readonly code?: unknown
  readonly url?: unknown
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

const extractSearchCandidates = (html: string): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  for (const item of html.matchAll(
    /<article\b[^>]*class=["'][^"']*\bAnime\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi
  )) {
    const block = item[1] ?? ''
    const slug = /href=["']\/anime\/([^"'/?#]+)\/?["']/i.exec(block)?.[1]
    const rawTitle =
      /<h3\b[^>]*class=["'][^"']*\bTitle\b[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i.exec(
        block
      )?.[1]
    if (!slug || !rawTitle) continue
    const title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, '')).trim()
    if (!title) continue
    candidates.push({ slug, title })
  }
  return candidates
}

/** Reads the inline `var videos = { "SUB": [...] };` script of an episode page. */
const extractEmbedUrls = (html: string): string[] => {
  const raw = /var videos\s*=\s*(\{[\s\S]*?\})\s*;/.exec(html)?.[1]
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return []
    const subEntries = (parsed as { SUB?: unknown }).SUB
    if (!Array.isArray(subEntries)) return []

    const urls: string[] = []
    for (const item of subEntries) {
      if (typeof item !== 'object' || item === null) continue
      const entry = item as AnimeFlvVideoEntry
      const candidate = entry.code ?? entry.url
      if (isHttpUrl(candidate)) {
        urls.push(candidate.trim())
      } else if (candidate !== entry.url && isHttpUrl(entry.url)) {
        urls.push(entry.url.trim())
      }
    }
    return urls
  } catch {
    return []
  }
}

export class AnimeFlvProvider implements VideoSourceProvider {
  readonly id = 'animeflv' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(options: AnimeFlvProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIMEFLV_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('animeflv')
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
    return `${this.origin}/browse?q=${encodeURIComponent(query)}`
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

      const episodeUrl = `${this.origin}/ver/${slug}-${lookup.episodeNumber}`
      const html = await this.fetchText(episodeUrl)
      if (html === null) return EMPTY_RESULT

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
              provider: 'animeflv',
              serverName: 'AnimeFLV (SUB ES)',
              audio: 'sub',
              format: resolved.format,
              quality: null,
              src: resolved.src,
              headers:
                Object.keys(resolved.headers).length > 0
                  ? resolved.headers
                  : null,
              priority: ANIMEFLV_PRIORITY,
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
