import { ISO639_2_TO_BCP47 } from '../languages/canonical.js'
import { createRoutedFetch } from './provider-routes.js'
import type {
  NormalizedSubtitleTrack,
  SubtitleProvider,
  SubtitleProviderLookup,
} from './types.js'

const DEFAULT_ANIZIP_BASE_URL = 'https://api.ani.zip'
const DEFAULT_OPENSUBTITLES_BASE_URL = 'https://opensubtitles-v3.strem.io'
const ANIZIP_TIMEOUT_MS = 6_000
const OPENSUBTITLES_TIMEOUT_MS = 8_000
const IMDB_ID_PATTERN = /^tt\d+$/

export interface OpenSubtitlesProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly aniZipBaseUrl?: string
  readonly openSubtitlesBaseUrl?: string
}

interface AniZipEpisodeEntry {
  readonly seasonNumber?: unknown
  readonly episodeNumber?: unknown
}

interface AniZipMappingsResponse {
  readonly mappings?: {
    readonly imdb_id?: unknown
    readonly type?: unknown
  } | null
  readonly episodes?: Readonly<Record<string, AniZipEpisodeEntry>> | null
}

interface AniZipEpisodeMapping {
  readonly seasonNumber: number
  readonly episodeNumber: number
}

interface AniZipMapping {
  readonly imdbId: string | null
  readonly type: string | null
  readonly hasEpisodes: boolean
  readonly episodes: Readonly<Record<string, AniZipEpisodeMapping>>
}

interface StremioSubtitleEntry {
  readonly url?: unknown
  readonly lang?: unknown
  readonly SubEncoding?: unknown
}

interface StremioSubtitlesResponse {
  readonly subtitles?: readonly StremioSubtitleEntry[]
}

const stripTrailingSlashes = (value: string): string =>
  value.replace(/\/+$/, '')

const mapLanguageCode = (rawCode: string): string => {
  const normalized = rawCode.trim().toLowerCase()
  return ISO639_2_TO_BCP47[normalized] ?? normalized
}

export class OpenSubtitlesProvider implements SubtitleProvider {
  readonly id = 'opensubtitles'

  private readonly fetchImpl: typeof fetch
  private readonly aniZipBaseUrl: string
  private readonly openSubtitlesBaseUrl: string
  private readonly mappingCache = new Map<number, AniZipMapping | null>()

  constructor(options: OpenSubtitlesProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('opensubtitles')
    this.aniZipBaseUrl = stripTrailingSlashes(
      options.aniZipBaseUrl ?? DEFAULT_ANIZIP_BASE_URL
    )
    this.openSubtitlesBaseUrl = stripTrailingSlashes(
      options.openSubtitlesBaseUrl ?? DEFAULT_OPENSUBTITLES_BASE_URL
    )
  }

  async resolveMapping(malId: number): Promise<AniZipMapping | null> {
    if (this.mappingCache.has(malId)) {
      return this.mappingCache.get(malId) ?? null
    }

    try {
      const response = await this.fetchImpl(
        `${this.aniZipBaseUrl}/mappings?mal_id=${malId}`,
        {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(ANIZIP_TIMEOUT_MS),
        }
      )

      if (!response.ok) {
        if (response.status === 404) {
          this.mappingCache.set(malId, null)
        }
        return null
      }

      const data = (await response.json()) as AniZipMappingsResponse
      const rawImdbId = data?.mappings?.imdb_id
      const imdbId =
        typeof rawImdbId === 'string' && IMDB_ID_PATTERN.test(rawImdbId)
          ? rawImdbId
          : null
      const rawType = data?.mappings?.type
      const type =
        typeof rawType === 'string' && rawType.trim().length > 0
          ? rawType.trim().toUpperCase()
          : null

      const episodes: Record<string, AniZipEpisodeMapping> = {}
      const rawEpisodes = data?.episodes
      const hasEpisodes =
        rawEpisodes !== null &&
        typeof rawEpisodes === 'object' &&
        !Array.isArray(rawEpisodes)
      if (hasEpisodes) {
        for (const [key, entry] of Object.entries(rawEpisodes)) {
          const s = entry?.seasonNumber
          const e = entry?.episodeNumber
          if (
            typeof s === 'number' &&
            Number.isInteger(s) &&
            s >= 0 &&
            typeof e === 'number' &&
            Number.isInteger(e) &&
            e >= 1
          ) {
            episodes[key] = { seasonNumber: s, episodeNumber: e }
          }
        }
      }

      const mapping: AniZipMapping = { imdbId, type, hasEpisodes, episodes }
      this.mappingCache.set(malId, mapping)
      return mapping
    } catch {
      return null
    }
  }

  async resolveImdbId(malId: number): Promise<string | null> {
    const mapping = await this.resolveMapping(malId)
    return mapping?.imdbId ?? null
  }

  async resolveSubtitles(
    lookup: SubtitleProviderLookup
  ): Promise<readonly NormalizedSubtitleTrack[]> {
    try {
      const mapping = await this.resolveMapping(lookup.malId)
      if (mapping === null || mapping.imdbId === null) {
        return []
      }

      let url: string
      if (mapping.type === 'MOVIE') {
        if (lookup.episodeNumber !== 1) return []
        url = `${this.openSubtitlesBaseUrl}/subtitles/movie/${mapping.imdbId}.json`
      } else {
        const mapped = mapping.episodes[String(lookup.episodeNumber)]
        if (mapped !== undefined && mapped.seasonNumber >= 1) {
          url = `${this.openSubtitlesBaseUrl}/subtitles/series/${mapping.imdbId}:${mapped.seasonNumber}:${mapped.episodeNumber}.json`
        } else if (mapped !== undefined && mapped.seasonNumber === 0) {
          // Special / OVA — never guess season 1.
          return []
        } else if (lookup.season !== undefined && lookup.season >= 1) {
          url = `${this.openSubtitlesBaseUrl}/subtitles/series/${mapping.imdbId}:${lookup.season}:${lookup.episodeNumber}.json`
        } else if (!mapping.hasEpisodes) {
          // Legacy AniZip response without `episodes`: only safe when caller explicitly provided season or no episodes map exists.
          return []
        } else {
          return []
        }
      }

      const response = await this.fetchImpl(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(OPENSUBTITLES_TIMEOUT_MS),
      })

      if (!response.ok) {
        return []
      }

      const data = (await response.json()) as StremioSubtitlesResponse
      if (!Array.isArray(data?.subtitles)) {
        return []
      }

      const bestByLanguage = new Map<
        string,
        { readonly url: string; readonly isUtf8: boolean }
      >()

      for (const entry of data.subtitles) {
        if (typeof entry.lang !== 'string' || typeof entry.url !== 'string') {
          continue
        }

        const trimmedLang = entry.lang.trim()
        const trimmedUrl = entry.url.trim()
        if (trimmedLang.length === 0 || !trimmedUrl.startsWith('https://')) {
          continue
        }

        const language = mapLanguageCode(trimmedLang)
        if (language.length === 0) {
          continue
        }

        const isUtf8 =
          typeof entry.SubEncoding === 'string' &&
          entry.SubEncoding.trim().toUpperCase() === 'UTF-8'

        const existing = bestByLanguage.get(language)
        if (existing === undefined || (!existing.isUtf8 && isUtf8)) {
          bestByLanguage.set(language, { url: trimmedUrl, isUtf8 })
        }
      }

      const tracks: NormalizedSubtitleTrack[] = []
      for (const [language, best] of bestByLanguage) {
        tracks.push({
          provider: this.id,
          language,
          src: best.url,
        })
      }

      return tracks
    } catch {
      return []
    }
  }
}
