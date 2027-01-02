import {
  type SlugCandidate,
  normalizeTitle,
  pickSeries,
} from './spanish-slug-match.js'
import type {
  NormalizedVideoSource,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_ANILIBRIA_ORIGIN = 'https://anilibria.top'
const DEFAULT_TIMEOUT_MS = 8_000
export const ANILIBRIA_PRIORITY = 35
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface AniLibriaProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface AniLibriaSearchItem {
  readonly alias?: unknown
  readonly year?: unknown
  readonly name?: {
    readonly main?: unknown
    readonly english?: unknown
    readonly alternative?: unknown
  } | null
}

interface AniLibriaEpisode {
  readonly ordinal?: unknown
  readonly hls_1080?: unknown
  readonly hls_720?: unknown
  readonly hls_480?: unknown
}

interface AniLibriaRelease {
  readonly episodes?: readonly AniLibriaEpisode[] | null
}

const asNonEmptyString = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const toCandidates = (items: readonly AniLibriaSearchItem[]): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  for (const item of items) {
    const slug = asNonEmptyString(item?.alias)
    if (!slug) continue
    const year =
      typeof item?.year === 'number' && Number.isFinite(item.year)
        ? item.year
        : null
    const names = [
      asNonEmptyString(item?.name?.english),
      asNonEmptyString(item?.name?.main),
      asNonEmptyString(item?.name?.alternative),
    ].filter((n): n is string => n !== null)
    for (const title of names) {
      candidates.push({ slug, title, year })
    }
  }
  return candidates
}

const pickBestHls = (
  episode: AniLibriaEpisode
): { src: string; quality: string } | null => {
  const options: Array<[string, unknown]> = [
    ['1080p', episode.hls_1080],
    ['720p', episode.hls_720],
    ['480p', episode.hls_480],
  ]
  for (const [quality, raw] of options) {
    const url = asNonEmptyString(raw)
    if (url && /^https?:\/\//i.test(url)) return { src: url, quality }
  }
  return null
}

/**
 * AniLibria (ru): Russian dub HLS provider backed by the official public
 * REST JSON API at `anilibria.top/api/v1/`.
 */
export class AniLibriaProvider implements VideoSourceProvider {
  readonly id = 'anilibria' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly aliasCache = new Map<string, string>()
  private readonly releaseCache = new Map<string, readonly AniLibriaEpisode[]>()

  constructor(options: AniLibriaProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANILIBRIA_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return (await response.json()) as T
    } catch {
      return null
    }
  }

  private async resolveAlias(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey =
      lookup.anilistId != null && lookup.anilistId > 0
        ? `anilist:${lookup.anilistId}`
        : lookup.malId != null && lookup.malId > 0
          ? `mal:${lookup.malId}`
          : `title:${normalizeTitle(title)}`
    const cached = this.aliasCache.get(cacheKey)
    if (cached !== undefined) return cached

    const queries = [title]
    for (const synonym of lookup.synonyms ?? []) {
      if (queries.length > MAX_FALLBACK_SYNONYM_QUERIES) break
      const trimmed = synonym.trim()
      if (trimmed && hasLatinCharacters(trimmed) && !queries.includes(trimmed)) {
        queries.push(trimmed)
      }
    }

    for (const query of queries) {
      const items = await this.fetchJson<AniLibriaSearchItem[]>(
        `${this.origin}/api/v1/app/search/releases?query=${encodeURIComponent(query)}`
      )
      if (!Array.isArray(items) || items.length === 0) continue
      const alias = pickSeries(toCandidates(items), {
        title: lookup.title,
        synonyms: lookup.synonyms,
        year: lookup.year,
      })
      if (alias !== null) {
        this.aliasCache.set(cacheKey, alias)
        return alias
      }
    }
    return null
  }

  private async loadEpisodes(
    alias: string
  ): Promise<readonly AniLibriaEpisode[]> {
    const cached = this.releaseCache.get(alias)
    if (cached !== undefined) return cached
    const release = await this.fetchJson<AniLibriaRelease>(
      `${this.origin}/api/v1/anime/releases/${encodeURIComponent(alias)}`
    )
    const episodes = Array.isArray(release?.episodes) ? release.episodes : []
    if (episodes.length > 0) this.releaseCache.set(alias, episodes)
    return episodes
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      if (
        lookup.preferredAudio !== undefined &&
        !lookup.preferredAudio.includes('dub')
      ) {
        return EMPTY_RESULT
      }
      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const alias = await this.resolveAlias(lookup, title)
      if (alias === null) return EMPTY_RESULT

      const episodes = await this.loadEpisodes(alias)
      const episode = episodes.find(
        (item) => Number(item?.ordinal) === lookup.episodeNumber
      )
      if (!episode) return EMPTY_RESULT

      const stream = pickBestHls(episode)
      if (!stream) return EMPTY_RESULT

      const source: NormalizedVideoSource = {
        provider: this.id,
        serverName: 'AniLibria (RU)',
        audio: 'dub',
        format: 'hls',
        quality: stream.quality,
        src: stream.src,
        headers: { Referer: `${this.origin}/` },
        priority: ANILIBRIA_PRIORITY,
        audioLanguage: 'ru',
        hardsubLanguage: null,
      }
      return { sources: [source], subtitles: [] }
    } catch {
      return EMPTY_RESULT
    }
  }
}
