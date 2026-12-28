import { ISO639_2_TO_BCP47 } from '../languages/canonical.js'
import { AniZipMappingCache } from './opensubtitles-mapping.js'
import { createRoutedFetch } from './provider-routes.js'
import type {
  NormalizedSubtitleTrack,
  SubtitleProvider,
  SubtitleProviderLookup,
} from './types.js'

const DEFAULT_ANIZIP_BASE_URL = 'https://api.ani.zip'
const DEFAULT_OPENSUBTITLES_BASE_URL = 'https://opensubtitles-v3.strem.io'
const OPENSUBTITLES_TIMEOUT_MS = 8_000

export interface OpenSubtitlesProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly aniZipBaseUrl?: string
  readonly openSubtitlesBaseUrl?: string
  /** Clock in milliseconds, for tests. */
  readonly now?: () => number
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
  private readonly openSubtitlesBaseUrl: string
  private readonly mappingCache: AniZipMappingCache

  constructor(options: OpenSubtitlesProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('opensubtitles')
    this.mappingCache = new AniZipMappingCache({
      fetchImpl: this.fetchImpl,
      baseUrl: stripTrailingSlashes(
        options.aniZipBaseUrl ?? DEFAULT_ANIZIP_BASE_URL
      ),
      now: options.now ?? Date.now,
    })
    this.openSubtitlesBaseUrl = stripTrailingSlashes(
      options.openSubtitlesBaseUrl ?? DEFAULT_OPENSUBTITLES_BASE_URL
    )
  }

  async resolveImdbId(malId: number): Promise<string | null> {
    return (await this.mappingCache.get(malId))?.imdbId ?? null
  }

  async resolveSubtitles(
    lookup: SubtitleProviderLookup
  ): Promise<readonly NormalizedSubtitleTrack[]> {
    try {
      const mapping = await this.mappingCache.get(
        lookup.malId,
        lookup.season === undefined ? lookup.episodeNumber : undefined
      )
      if (!mapping?.imdbId) {
        return []
      }

      // Never guess the season: no track is better than another episode's.
      const numbering =
        lookup.season === undefined
          ? mapping.episodes.get(String(lookup.episodeNumber))
          : { season: lookup.season, episodeNumber: lookup.episodeNumber }
      if (numbering === undefined) {
        return []
      }

      const url = `${this.openSubtitlesBaseUrl}/subtitles/series/${mapping.imdbId}:${numbering.season}:${numbering.episodeNumber}.json`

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
