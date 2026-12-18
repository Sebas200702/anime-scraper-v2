import { createRoutedFetch } from './provider-routes.js'
import { type SlugCandidate, pickSeries } from './spanish-slug-match.js'
import type {
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
  VideoStreamFormat,
} from './types.js'

const DEFAULT_API_ORIGIN = 'https://api.allanime.day'
const DEFAULT_CLOCK_ORIGIN = 'https://allanime.day'
const DEFAULT_REFERER = 'https://allmanga.to'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const XOR_KEY = 0x38
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const ALLANIME_PRIORITY = 15

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

const SEARCH_QUERY =
  'query($search: SearchInput, $limit: Int, $page: Int, $translationType: VaildTranslationTypeEnumType, $countryOrigin: VaildCountryOriginEnumType) { shows(search: $search, limit: $limit, page: $page, translationType: $translationType, countryOrigin: $countryOrigin) { edges { _id name englishName nativeName malId aniListId availableEpisodes } } }'

const EPISODE_QUERY =
  'query($showId: String!, $translationType: VaildTranslationTypeEnumType!, $episodeString: String!) { episode(showId: $showId, translationType: $translationType, episodeString: $episodeString) { sourceUrls } }'

const ALLOWED_HEADER_MAP: Readonly<Record<string, string>> = {
  referer: 'Referer',
  origin: 'Origin',
  'user-agent': 'User-Agent',
}

export interface AllAnimeProviderOptions {
  readonly apiOrigin?: string
  readonly clockOrigin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface AllAnimeShowEdge {
  readonly _id?: unknown
  readonly name?: unknown
  readonly englishName?: unknown
  readonly nativeName?: unknown
  readonly malId?: unknown
  readonly aniListId?: unknown
  readonly availableEpisodes?: unknown
}

interface AllAnimeSourceUrlEntry {
  readonly sourceUrl?: unknown
  readonly sourceName?: unknown
}

interface AllAnimeClockLink {
  readonly link?: unknown
  readonly hls?: unknown
  readonly mp4?: unknown
  readonly resolutionStr?: unknown
  readonly headers?: unknown
}

interface ResolvedCandidate {
  readonly source: NormalizedVideoSource
  readonly resolutionScore: number
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

/**
 * Decodes an AllAnime `sourceUrl` value.
 *
 * Values prefixed with `--` are hex-encoded bytes XORed with `0x38` (56).
 * Decoded `/clock` paths are normalized to `/clock.json` when not already set.
 * Non-encoded values pass through unchanged.
 */
export const decodeAllAnimeSourceUrl = (raw: string): string => {
  if (!raw.startsWith('--')) return raw
  const hex = raw.slice(2)
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return ''
  }

  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16) ^ XOR_KEY
  }

  const decoded = new TextDecoder().decode(bytes)
  if (decoded.includes('/clock') && !decoded.includes('/clock.json')) {
    return decoded.replace('/clock', '/clock.json')
  }
  return decoded
}

const matchesNumericId = (
  raw: unknown,
  target: number | null | undefined
): boolean => {
  if (target == null || target <= 0) return false
  if (typeof raw === 'number') return raw === target
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return trimmed !== '' && Number(trimmed) === target
  }
  return false
}

const pickShowIdFromEdges = (
  edges: readonly AllAnimeShowEdge[],
  lookup: VideoProviderLookup
): string | null => {
  const validEdges = edges.filter(
    (edge): edge is AllAnimeShowEdge & { readonly _id: string } =>
      typeof edge._id === 'string' && edge._id.trim() !== ''
  )
  if (validEdges.length === 0) return null

  for (const edge of validEdges) {
    if (matchesNumericId(edge.aniListId, lookup.anilistId)) {
      return edge._id
    }
  }

  for (const edge of validEdges) {
    if (matchesNumericId(edge.malId, lookup.malId)) {
      return edge._id
    }
  }

  const candidates: SlugCandidate[] = []
  for (const edge of validEdges) {
    if (typeof edge.name === 'string' && edge.name.trim() !== '') {
      candidates.push({ slug: edge._id, title: edge.name.trim() })
    }
    if (
      typeof edge.englishName === 'string' &&
      edge.englishName.trim() !== ''
    ) {
      candidates.push({ slug: edge._id, title: edge.englishName.trim() })
    }
  }

  return pickSeries(candidates, {
    title: lookup.title,
    synonyms: lookup.synonyms,
  })
}

const resolveModes = (
  preferredAudio: readonly VideoAudioTrack[] | undefined
): readonly VideoAudioTrack[] => {
  if (preferredAudio === undefined) return ['sub', 'dub']
  const modes: VideoAudioTrack[] = []
  for (const audio of preferredAudio) {
    if ((audio === 'sub' || audio === 'dub') && !modes.includes(audio)) {
      modes.push(audio)
    }
  }
  return modes
}

const whitelistHeaders = (
  raw: unknown
): Readonly<Record<string, string>> | null => {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed === '') continue
    const canonical = ALLOWED_HEADER_MAP[key.toLowerCase()]
    if (canonical !== undefined) {
      out[canonical] = trimmed
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

const normalizeQuality = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const lower = trimmed.toLowerCase()
  if (
    lower === 'hls' ||
    lower === 'mp4' ||
    lower === 'auto' ||
    lower === 'default'
  ) {
    return null
  }
  const numeric = /^(\d{3,4})p?$/i.exec(trimmed)
  if (numeric) return `${numeric[1]}p`
  return trimmed
}

const resolutionScore = (quality: string | null): number => {
  if (quality === null) return 0
  const match = /(\d{3,4})p/i.exec(quality)
  if (match) return Number(match[1])
  if (/\b(4k|uhd)\b/i.test(quality)) return 2160
  return 0
}

const detectDirectFormat = (url: string): VideoStreamFormat | null => {
  if (!url.startsWith('https://')) return null
  try {
    const parsed = new URL(url)
    const pathname = parsed.pathname.toLowerCase()
    if (/\.m3u8$/i.test(pathname) || /\bhls\b/i.test(pathname)) return 'hls'
    if (/\.mp4$/i.test(pathname) || /\bmp4\b/i.test(pathname)) return 'mp4'
    return null
  } catch {
    return null
  }
}

const detectClockFormat = (
  link: AllAnimeClockLink
): VideoStreamFormat | null => {
  if (typeof link.link !== 'string' || !/^https?:\/\//i.test(link.link)) {
    return null
  }
  if (link.hls === true || /\.m3u8(?:[?#]|$)/i.test(link.link)) return 'hls'
  if (link.mp4 === true || /\.mp4(?:[?#]|$)/i.test(link.link)) return 'mp4'
  return null
}

const formatServerName = (
  sourceName: string,
  audio: VideoAudioTrack
): string => {
  const audioLabel = audio.toUpperCase()
  const trimmed = sourceName.trim()
  return trimmed !== ''
    ? `AllAnime ${trimmed} (${audioLabel})`
    : `AllAnime (${audioLabel})`
}

const compareCandidates = (
  a: ResolvedCandidate,
  b: ResolvedCandidate
): number => {
  const formatRank = (format: VideoStreamFormat): number =>
    format === 'hls' ? 0 : 1
  const formatDiff = formatRank(a.source.format) - formatRank(b.source.format)
  if (formatDiff !== 0) return formatDiff
  return b.resolutionScore - a.resolutionScore
}

export class AllAnimeProvider implements VideoSourceProvider {
  readonly id = 'allanime' as const

  private readonly apiOrigin: string
  private readonly clockOrigin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly showIdCache = new Map<string, string>()

  constructor(options: AllAnimeProviderOptions = {}) {
    this.apiOrigin = (options.apiOrigin ?? DEFAULT_API_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.clockOrigin = (options.clockOrigin ?? DEFAULT_CLOCK_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('allanime')
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          Referer: DEFAULT_REFERER,
          'User-Agent': BROWSER_USER_AGENT,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return (await response.json()) as T
    } catch {
      return null
    }
  }

  private graphqlUrl(
    query: string,
    variables: Readonly<Record<string, unknown>>
  ): string {
    const url = new URL(`${this.apiOrigin}/api`)
    url.searchParams.set('variables', JSON.stringify(variables))
    url.searchParams.set('query', query)
    return url.href
  }

  private buildCacheKey(
    lookup: VideoProviderLookup,
    title: string | undefined
  ): string | null {
    if (lookup.anilistId != null && lookup.anilistId > 0) {
      return `anilist:${lookup.anilistId}`
    }
    if (lookup.malId != null && lookup.malId > 0) {
      return `mal:${lookup.malId}`
    }
    if (title) {
      return `title:${title.toLowerCase()}`
    }
    return null
  }

  private async resolveShowId(
    lookup: VideoProviderLookup,
    translationType: VideoAudioTrack
  ): Promise<string | null> {
    const title =
      lookup.title?.trim() ||
      lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
    const cacheKey = this.buildCacheKey(lookup, title)
    if (cacheKey !== null) {
      const cached = this.showIdCache.get(cacheKey)
      if (cached !== undefined) return cached
    }

    if (!title) return null

    const queries = [title]
    for (const synonym of lookup.synonyms ?? []) {
      if (queries.length > MAX_FALLBACK_SYNONYM_QUERIES) break
      const trimmed = synonym.trim()
      if (
        trimmed &&
        hasLatinCharacters(trimmed) &&
        !queries.includes(trimmed)
      ) {
        queries.push(trimmed)
      }
    }

    for (const query of queries) {
      const payload = await this.fetchJson<{
        readonly data?: {
          readonly shows?: {
            readonly edges?: readonly AllAnimeShowEdge[]
          }
        }
      }>(
        this.graphqlUrl(SEARCH_QUERY, {
          search: {
            allowAdult: true,
            allowUnknown: true,
            query,
          },
          limit: 20,
          page: 1,
          translationType,
          countryOrigin: 'ALL',
        })
      )
      const edges = payload?.data?.shows?.edges
      if (!Array.isArray(edges) || edges.length === 0) continue

      const showId = pickShowIdFromEdges(edges, lookup)
      if (showId !== null) {
        if (cacheKey !== null) this.showIdCache.set(cacheKey, showId)
        return showId
      }
    }

    return null
  }

  private async resolveSourceEntry(
    entry: AllAnimeSourceUrlEntry,
    audio: VideoAudioTrack
  ): Promise<readonly ResolvedCandidate[]> {
    if (typeof entry.sourceUrl !== 'string' || entry.sourceUrl.trim() === '') {
      return []
    }
    const sourceName =
      typeof entry.sourceName === 'string' ? entry.sourceName : ''
    const decoded = decodeAllAnimeSourceUrl(entry.sourceUrl.trim())
    if (decoded === '') return []

    const audioLanguage = audio === 'sub' ? 'ja' : 'en'
    const serverName = formatServerName(sourceName, audio)

    if (decoded.startsWith('/')) {
      const clockPayload = await this.fetchJson<{
        readonly links?: readonly AllAnimeClockLink[]
      }>(`${this.clockOrigin}${decoded}`)
      const links = clockPayload?.links
      if (!Array.isArray(links) || links.length === 0) return []

      const results: ResolvedCandidate[] = []
      for (const item of links) {
        const format = detectClockFormat(item)
        if (format === null || typeof item.link !== 'string') continue
        const quality = normalizeQuality(item.resolutionStr)
        results.push({
          source: {
            provider: 'allanime',
            serverName,
            audio,
            format,
            quality,
            src: item.link,
            headers: whitelistHeaders(item.headers),
            priority: ALLANIME_PRIORITY,
            audioLanguage,
            hardsubLanguage: null,
          },
          resolutionScore: resolutionScore(quality),
        })
      }
      return results
    }

    const directFormat = detectDirectFormat(decoded)
    if (directFormat !== null) {
      return [
        {
          source: {
            provider: 'allanime',
            serverName,
            audio,
            format: directFormat,
            quality: null,
            src: decoded,
            headers: null,
            priority: ALLANIME_PRIORITY,
            audioLanguage,
            hardsubLanguage: null,
          },
          resolutionScore: 0,
        },
      ]
    }

    return []
  }

  private async resolveMode(
    showId: string,
    episodeNumber: number,
    audio: VideoAudioTrack
  ): Promise<readonly NormalizedVideoSource[]> {
    const payload = await this.fetchJson<{
      readonly data?: {
        readonly episode?: {
          readonly sourceUrls?: readonly AllAnimeSourceUrlEntry[]
        }
      }
    }>(
      this.graphqlUrl(EPISODE_QUERY, {
        showId,
        translationType: audio,
        episodeString: String(episodeNumber),
      })
    )
    const sourceUrls = payload?.data?.episode?.sourceUrls
    if (!Array.isArray(sourceUrls) || sourceUrls.length === 0) return []

    const nested = await Promise.all(
      sourceUrls.map((entry) => this.resolveSourceEntry(entry, audio))
    )
    const sorted = nested.flat().sort(compareCandidates)

    const seen = new Set<string>()
    const deduped: NormalizedVideoSource[] = []
    for (const candidate of sorted) {
      if (seen.has(candidate.source.src)) continue
      seen.add(candidate.source.src)
      deduped.push(candidate.source)
    }
    return deduped
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const modes = resolveModes(lookup.preferredAudio)
      if (modes.length === 0) return EMPTY_RESULT

      const showId = await this.resolveShowId(lookup, modes[0] ?? 'sub')
      if (showId === null) return EMPTY_RESULT

      const perMode = await Promise.all(
        modes.map((mode) =>
          this.resolveMode(showId, lookup.episodeNumber, mode)
        )
      )
      const sources = perMode.flat()
      if (sources.length === 0) return EMPTY_RESULT

      return { sources, subtitles: [] }
    } catch {
      return EMPTY_RESULT
    }
  }
}
