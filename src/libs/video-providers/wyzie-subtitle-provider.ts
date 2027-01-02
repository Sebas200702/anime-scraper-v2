import { ISO639_2_TO_BCP47 } from '../languages/canonical.js'
import { OpenSubtitlesProvider } from './opensubtitles-provider.js'
import type {
  NormalizedSubtitleTrack,
  SubtitleProvider,
  SubtitleProviderLookup,
} from './types.js'

const DEFAULT_WYZIE_BASE_URL = 'https://sub.wyzie.io'
const DEFAULT_ANIZIP_BASE_URL = 'https://api.ani.zip'
const DEFAULT_TIMEOUT_MS = 8_000

export interface WyzieSubtitleProviderOptions {
  readonly apiKey: string
  readonly fetchImpl?: typeof fetch
  readonly baseUrl?: string
  readonly aniZipBaseUrl?: string
  readonly timeoutMs?: number
}

interface WyzieSubtitleEntry {
  readonly url?: unknown
  readonly language?: unknown
  readonly format?: unknown
  readonly display?: unknown
}

const stripTrailingSlashes = (value: string): string =>
  value.replace(/\/+$/, '')

const mapLanguageCode = (rawCode: string): string => {
  const normalized = rawCode.trim().toLowerCase()
  return ISO639_2_TO_BCP47[normalized] ?? normalized
}

/**
 * Optional multi-source subtitle fallback via Wyzie Subs (`sub.wyzie.io`).
 * Requires `WYZIE_API_KEY`. Uses exact AniZip season/episode/movie mapping
 * (reusing `OpenSubtitlesProvider.resolveMapping`).
 */
export class WyzieSubtitleProvider implements SubtitleProvider {
  readonly id = 'wyzie'

  private readonly apiKey: string
  private readonly fetchImpl: typeof fetch
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private readonly mapper: OpenSubtitlesProvider

  constructor(options: WyzieSubtitleProviderOptions) {
    this.apiKey = options.apiKey.trim()
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.baseUrl = stripTrailingSlashes(
      options.baseUrl ?? DEFAULT_WYZIE_BASE_URL
    )
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.mapper = new OpenSubtitlesProvider({
      fetchImpl: this.fetchImpl,
      aniZipBaseUrl: options.aniZipBaseUrl ?? DEFAULT_ANIZIP_BASE_URL,
    })
  }

  async resolveSubtitles(
    lookup: SubtitleProviderLookup
  ): Promise<readonly NormalizedSubtitleTrack[]> {
    if (!this.apiKey) return []
    if (!Number.isInteger(lookup.malId) || lookup.malId <= 0) return []
    if (!Number.isInteger(lookup.episodeNumber) || lookup.episodeNumber <= 0) {
      return []
    }

    try {
      const mapping = await this.mapper.resolveMapping(lookup.malId)
      if (mapping === null || mapping.imdbId === null) return []

      const params = new URLSearchParams({
        id: mapping.imdbId,
        key: this.apiKey,
      })

      if (mapping.type === 'MOVIE') {
        if (lookup.episodeNumber !== 1) return []
      } else {
        const mapped = mapping.episodes[String(lookup.episodeNumber)]
        if (mapped !== undefined && mapped.seasonNumber >= 1) {
          params.set('season', String(mapped.seasonNumber))
          params.set('episode', String(mapped.episodeNumber))
        } else if (mapped !== undefined && mapped.seasonNumber === 0) {
          return []
        } else if (lookup.season !== undefined && lookup.season >= 1) {
          params.set('season', String(lookup.season))
          params.set('episode', String(lookup.episodeNumber))
        } else {
          return []
        }
      }

      const res = await this.fetchImpl(
        `${this.baseUrl}/search?${params.toString()}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      )
      if (!res.ok) return []

      const data = (await res.json()) as unknown
      if (!Array.isArray(data)) return []

      const bestByLanguage = new Map<
        string,
        { readonly url: string; readonly isVtt: boolean; readonly label?: string }
      >()

      for (const entry of data as readonly WyzieSubtitleEntry[]) {
        if (typeof entry?.url !== 'string' || typeof entry?.language !== 'string') {
          continue
        }
        const url = entry.url.trim()
        if (!url.startsWith('https://')) continue

        const format =
          typeof entry.format === 'string'
            ? entry.format.trim().toLowerCase()
            : ''
        if (format && format !== 'vtt' && format !== 'srt') continue

        const language = mapLanguageCode(entry.language)
        if (!language) continue

        const isVtt = format === 'vtt' || /\.vtt(?:[?#]|$)/i.test(url)
        const label =
          typeof entry.display === 'string' && entry.display.trim() !== ''
            ? entry.display.trim()
            : undefined

        const existing = bestByLanguage.get(language)
        if (existing === undefined || (!existing.isVtt && isVtt)) {
          bestByLanguage.set(language, { url, isVtt, label })
        }
      }

      const tracks: NormalizedSubtitleTrack[] = []
      for (const [language, best] of bestByLanguage) {
        tracks.push({
          provider: this.id,
          language,
          ...(best.label ? { label: best.label } : {}),
          src: best.url,
        })
      }
      return tracks
    } catch {
      return []
    }
  }
}
