import { orderEmbeds, resolveEmbed } from './embed-resolvers.js'
import { createImpitFetch } from './impit-fetch.js'
import type {
  NormalizedVideoSource,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_DOCCHI_API = 'https://api.docchi.pl/v1'
const DEFAULT_DOCCHI_ORIGIN = 'https://docchi.pl'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_RESOLVE_CANDIDATES = 4
export const DOCCHI_PRIORITY = 28

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface DocchiProviderOptions {
  readonly apiOrigin?: string
  readonly siteOrigin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface DocchiSeriesEntry {
  readonly mal_id?: unknown
  readonly slug?: unknown
}

interface DocchiEpisodeEntry {
  readonly player?: unknown
}

/**
 * Docchi.pl video provider (`pl` hardsub, exact MAL ID match).
 * Extracts direct HLS/MP4 URLs via `embed-resolvers.ts` — never returns raw embeds.
 */
export class DocchiProvider implements VideoSourceProvider {
  readonly id = 'docchi' as const

  private readonly apiOrigin: string
  private readonly siteOrigin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<number, string | null>()

  constructor(options: DocchiProviderOptions = {}) {
    this.apiOrigin = (options.apiOrigin ?? DEFAULT_DOCCHI_API).replace(
      /\/+$/,
      ''
    )
    this.siteOrigin = (options.siteOrigin ?? DEFAULT_DOCCHI_ORIGIN).replace(
      /\/+$/,
      ''
    )
    const defaultFetch = options.fetchImpl ?? createImpitFetch()
    this.fetchImpl = defaultFetch
    this.embedFetchImpl = options.embedFetchImpl ?? defaultFetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async resolveSlug(malId: number): Promise<string | null> {
    if (this.slugCache.has(malId)) {
      return this.slugCache.get(malId) ?? null
    }
    const res = await this.fetchImpl(
      `${this.apiOrigin}/series/related/${malId}`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      }
    )
    if (!res.ok) {
      if (res.status === 404) this.slugCache.set(malId, null)
      return null
    }
    const data = (await res.json()) as unknown
    if (!Array.isArray(data)) return null
    const exact = (data as readonly DocchiSeriesEntry[]).find(
      (entry) =>
        entry?.mal_id === malId &&
        typeof entry.slug === 'string' &&
        entry.slug.trim() !== ''
    )
    const slug =
      exact && typeof exact.slug === 'string' ? exact.slug.trim() : null
    this.slugCache.set(malId, slug)
    return slug
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    if (
      lookup.preferredAudio !== undefined &&
      !lookup.preferredAudio.includes('sub')
    ) {
      return EMPTY_RESULT
    }
    const malId = lookup.malId
    if (!malId || !Number.isInteger(malId) || malId <= 0) return EMPTY_RESULT
    if (!Number.isInteger(lookup.episodeNumber) || lookup.episodeNumber <= 0) {
      return EMPTY_RESULT
    }

    try {
      const slug = await this.resolveSlug(malId)
      if (!slug) return EMPTY_RESULT

      const epRes = await this.fetchImpl(
        `${this.apiOrigin}/episodes/find/${encodeURIComponent(slug)}/${lookup.episodeNumber}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      )
      if (!epRes.ok) return EMPTY_RESULT

      const data = (await epRes.json()) as unknown
      if (!Array.isArray(data)) return EMPTY_RESULT

      const rawUrls: string[] = []
      const seen = new Set<string>()
      for (const entry of data as readonly DocchiEpisodeEntry[]) {
        if (typeof entry?.player !== 'string') continue
        const url = entry.player.trim()
        if (!url.startsWith('http') || seen.has(url)) continue
        seen.add(url)
        rawUrls.push(url)
      }

      const candidates = orderEmbeds(rawUrls).slice(0, MAX_RESOLVE_CANDIDATES)
      for (const embedUrl of candidates) {
        const resolved = await resolveEmbed(embedUrl, {
          fetchImpl: this.embedFetchImpl,
          timeoutMs: this.timeoutMs,
          referer: `${this.siteOrigin}/`,
        })
        if (!resolved) continue

        const source: NormalizedVideoSource = {
          provider: this.id,
          serverName: `Docchi ${resolved.host} (PL)`,
          audio: 'sub',
          format: resolved.format,
          quality: null,
          src: resolved.src,
          headers: resolved.headers,
          priority: DOCCHI_PRIORITY,
          audioLanguage: 'ja',
          hardsubLanguage: 'pl',
        }
        return { sources: [source], subtitles: [] }
      }

      return EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
