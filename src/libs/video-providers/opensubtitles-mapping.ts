/** The part of an ani.zip mapping that OpenSubtitles lookups need. */

const ANIZIP_TIMEOUT_MS = 6_000
const MISSING_EPISODE_RETRY_MS = 60 * 60 * 1000
const IMDB_ID_PATTERN = /^tt\d+$/

export interface EpisodeNumbering {
  readonly season: number
  readonly episodeNumber: number
}

export interface AnimeMapping {
  readonly imdbId: string | null
  /** Keyed by the MAL episode number; only entries with both numbers. */
  readonly episodes: ReadonlyMap<string, EpisodeNumbering>
}

export interface AniZipMappingCacheOptions {
  readonly fetchImpl: typeof fetch
  readonly baseUrl: string
  readonly now: () => number
}

interface AniZipMappingsResponse {
  readonly mappings?: { readonly imdb_id?: unknown } | null
  readonly episodes?: Record<
    string,
    { readonly seasonNumber?: unknown; readonly episodeNumber?: unknown } | null
  > | null
}

const isPositiveInteger = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) > 0

const parseMapping = (data: AniZipMappingsResponse | null): AnimeMapping => {
  const rawImdbId = data?.mappings?.imdb_id
  const episodes = new Map<string, EpisodeNumbering>()

  for (const [key, entry] of Object.entries(data?.episodes ?? {})) {
    const season = entry?.seasonNumber
    const episodeNumber = entry?.episodeNumber
    if (isPositiveInteger(season) && isPositiveInteger(episodeNumber)) {
      episodes.set(key, { season, episodeNumber })
    }
  }

  return {
    imdbId:
      typeof rawImdbId === 'string' && IMDB_ID_PATTERN.test(rawImdbId)
        ? rawImdbId
        : null,
    episodes,
  }
}

export class AniZipMappingCache {
  private readonly entries = new Map<
    number,
    { readonly mapping: AnimeMapping; readonly checkedAt: number }
  >()

  constructor(private readonly options: AniZipMappingCacheOptions) {}

  /**
   * Cached mapping of a MAL id, or null when ani.zip could not be read.
   * With `episodeNumber`, a mapping that lacks that episode is fetched again
   * once the retry interval has passed, so newly aired episodes appear.
   */
  async get(
    malId: number,
    episodeNumber?: number
  ): Promise<AnimeMapping | null> {
    const cached = this.entries.get(malId)
    if (cached !== undefined) {
      const isMissingEpisode =
        episodeNumber !== undefined &&
        !cached.mapping.episodes.has(String(episodeNumber))
      const age = this.options.now() - cached.checkedAt
      if (!isMissingEpisode || age < MISSING_EPISODE_RETRY_MS) {
        return cached.mapping
      }
    }

    const mapping = (await this.fetchMapping(malId)) ?? cached?.mapping ?? null
    if (mapping !== null) {
      this.entries.set(malId, { mapping, checkedAt: this.options.now() })
    }
    return mapping
  }

  private async fetchMapping(malId: number): Promise<AnimeMapping | null> {
    try {
      const response = await this.options.fetchImpl(
        `${this.options.baseUrl}/mappings?mal_id=${malId}`,
        {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(ANIZIP_TIMEOUT_MS),
        }
      )

      if (!response.ok) {
        return response.status === 404 ? parseMapping(null) : null
      }

      return parseMapping((await response.json()) as AniZipMappingsResponse)
    } catch {
      return null
    }
  }
}
