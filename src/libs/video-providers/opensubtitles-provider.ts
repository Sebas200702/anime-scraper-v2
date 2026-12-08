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

const ISO639_2_TO_BCP47: Readonly<Record<string, string>> = {
  eng: 'en',
  spa: 'es',
  pob: 'pt-BR',
  por: 'pt',
  fra: 'fr',
  fre: 'fr',
  deu: 'de',
  ger: 'de',
  ita: 'it',
  jpn: 'ja',
  kor: 'ko',
  ara: 'ar',
  rus: 'ru',
  zho: 'zh',
  chi: 'zh',
  zht: 'zh-TW',
  ind: 'id',
  tur: 'tr',
  vie: 'vi',
  cat: 'ca',
  pol: 'pl',
  nld: 'nl',
  dut: 'nl',
  tha: 'th',
  fin: 'fi',
  ell: 'el',
  ron: 'ro',
  hrv: 'hr',
  ben: 'bn',
  fas: 'fa',
}

export interface OpenSubtitlesProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly aniZipBaseUrl?: string
  readonly openSubtitlesBaseUrl?: string
}

interface AniZipMappingsResponse {
  readonly mappings?: {
    readonly imdb_id?: unknown
  } | null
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
  private readonly imdbIdCache = new Map<number, string | null>()

  constructor(options: OpenSubtitlesProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.aniZipBaseUrl = stripTrailingSlashes(
      options.aniZipBaseUrl ?? DEFAULT_ANIZIP_BASE_URL
    )
    this.openSubtitlesBaseUrl = stripTrailingSlashes(
      options.openSubtitlesBaseUrl ?? DEFAULT_OPENSUBTITLES_BASE_URL
    )
  }

  async resolveImdbId(malId: number): Promise<string | null> {
    if (this.imdbIdCache.has(malId)) {
      return this.imdbIdCache.get(malId) ?? null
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
          this.imdbIdCache.set(malId, null)
        }
        return null
      }

      const data = (await response.json()) as AniZipMappingsResponse
      const rawImdbId = data?.mappings?.imdb_id
      const imdbId =
        typeof rawImdbId === 'string' && IMDB_ID_PATTERN.test(rawImdbId)
          ? rawImdbId
          : null

      this.imdbIdCache.set(malId, imdbId)
      return imdbId
    } catch {
      return null
    }
  }

  async resolveSubtitles(
    lookup: SubtitleProviderLookup
  ): Promise<readonly NormalizedSubtitleTrack[]> {
    try {
      const imdbId = await this.resolveImdbId(lookup.malId)
      if (imdbId === null) {
        return []
      }

      const season = lookup.season ?? 1
      const url = `${this.openSubtitlesBaseUrl}/subtitles/series/${imdbId}:${season}:${lookup.episodeNumber}.json`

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
