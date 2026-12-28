import { createRoutedFetch } from './provider-routes.js'
import { parseSkipTimes } from './skip-times.js'
import { type SlugCandidate, pickSeries } from './spanish-slug-match.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
  VideoStreamFormat,
} from './types.js'

const DEFAULT_API_ORIGIN = 'https://core.justanime.to/api'
const DEFAULT_SITE_ORIGIN = 'https://justanime.to'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const JUSTANIME_PRIORITY = 19

/** Ordered by reliability: direct upstream HLS first, then proxied HLS, then MP4. */
const PREFERRED_SERVERS = ['momo', 'calm', 'onyx', 'revo', 'gigi'] as const

const ALLOWED_HEADER_MAP: Readonly<Record<string, string>> = {
  referer: 'Referer',
  origin: 'Origin',
  'user-agent': 'User-Agent',
}

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface JustAnimeProviderOptions {
  readonly apiOrigin?: string
  readonly siteOrigin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface JustAnimeSearchItem {
  readonly id: number
  readonly english: string | null
  readonly romaji: string | null
  readonly year: number | null
}

interface RawSource {
  readonly url: string
  readonly isM3U8: boolean
  readonly quality: string | null
  readonly type: string | null
}

interface RawSubtitle {
  readonly file: string
  readonly label: string
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const asNonEmptyString = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

const asPositiveInt = (value: unknown): number | null => {
  const num = Number(value)
  return Number.isInteger(num) && num > 0 ? num : null
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const parseHttpUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.href
      : null
  } catch {
    return null
  }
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

const sanitizeHeaders = (
  raw: unknown
): Readonly<Record<string, string>> | null => {
  const record = asRecord(raw)
  if (record === null) return null
  const out: Record<string, string> = {}
  let count = 0
  for (const [key, value] of Object.entries(record)) {
    const canonical = ALLOWED_HEADER_MAP[key.toLowerCase()]
    const val = asNonEmptyString(value)
    if (canonical && val) {
      out[canonical] = val
      count++
    }
  }
  return count > 0 ? out : null
}

/**
 * Momo's `intro` / `outro` are MegaPlay's values for its file, so they only
 * apply when the stream is that file: the one that demands MegaPlay's referer.
 */
const isMegaPlayStream = (
  server: string,
  headers: Readonly<Record<string, string>> | null
): boolean => {
  const referer = parseHttpUrl(headers?.Referer)
  return (
    server === 'momo' &&
    referer !== null &&
    new URL(referer).hostname === 'megaplay.buzz'
  )
}

const detectFormat = (source: RawSource): VideoStreamFormat => {
  if (source.isM3U8) return 'hls'
  const typeLower = source.type?.toLowerCase() ?? ''
  if (typeLower.includes('hls') || typeLower.includes('mpegurl')) return 'hls'
  if (typeLower.includes('webm')) return 'webm'
  if (typeLower.includes('mp4')) return 'mp4'

  try {
    const pathname = new URL(source.url).pathname.toLowerCase()
    if (pathname.includes('.m3u8')) return 'hls'
    if (pathname.endsWith('.webm')) return 'webm'
    if (pathname.endsWith('.mp4')) return 'mp4'
  } catch {
    // Fall through to default
  }
  return 'hls'
}

const normalizeQuality = (raw: string | null): string | null => {
  if (!raw) return null
  const trimmed = raw.trim()
  if (trimmed === '') return null
  const lower = trimmed.toLowerCase()
  if (
    lower === 'auto' ||
    lower === 'default' ||
    lower === 'hls' ||
    lower === 'mp4'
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

const parseRawSources = (value: unknown): RawSource[] => {
  if (!Array.isArray(value)) return []
  const sources: RawSource[] = []
  for (const item of value) {
    const record = asRecord(item)
    if (record === null) continue
    const url = parseHttpUrl(record.url ?? record.file)
    if (url === null) continue
    sources.push({
      url,
      isM3U8: record.isM3U8 === true,
      quality:
        asNonEmptyString(record.quality) ?? asNonEmptyString(record.label),
      type: asNonEmptyString(record.type),
    })
  }
  return sources
}

const pickBestSource = (
  sources: readonly RawSource[]
): {
  readonly url: string
  readonly format: VideoStreamFormat
  readonly quality: string | null
} | null => {
  let best: {
    readonly url: string
    readonly format: VideoStreamFormat
    readonly quality: string | null
    readonly score: number
  } | null = null

  for (const entry of sources) {
    const format = detectFormat(entry)
    const quality = normalizeQuality(entry.quality)
    const formatBonus = format === 'hls' ? 10_000 : format === 'mp4' ? 5_000 : 0
    const score = formatBonus + resolutionScore(quality)
    if (best === null || score > best.score) {
      best = { url: entry.url, format, quality, score }
    }
  }

  return best
    ? { url: best.url, format: best.format, quality: best.quality }
    : null
}

const parseSubtitles = (value: unknown): RawSubtitle[] => {
  if (!Array.isArray(value)) return []
  const tracks: RawSubtitle[] = []
  for (const item of value) {
    const record = asRecord(item)
    if (record === null) continue
    const kind = asNonEmptyString(record.kind)?.toLowerCase()
    if (kind && kind !== 'captions' && kind !== 'subtitles') continue
    const file = parseHttpUrl(record.file ?? record.url)
    const label =
      asNonEmptyString(record.label) ?? asNonEmptyString(record.lang)
    if (!file || !label) continue
    tracks.push({ file, label })
  }
  return tracks
}

const extractSearchItems = (payload: unknown): JustAnimeSearchItem[] => {
  const root = asRecord(payload)
  if (root === null || !Array.isArray(root.results)) return []

  const items: JustAnimeSearchItem[] = []
  for (const entry of root.results) {
    const item = asRecord(entry)
    if (item === null) continue
    const id = asPositiveInt(item.id)
    if (id === null) continue
    const titleObj = asRecord(item.title)
    const english = titleObj
      ? asNonEmptyString(titleObj.english)
      : asNonEmptyString(item.title)
    const romaji = titleObj ? asNonEmptyString(titleObj.romaji) : null
    if (!english && !romaji) continue
    items.push({
      id,
      english,
      romaji,
      year: asPositiveInt(item.year),
    })
  }
  return items
}

const pickMatchingAnilistId = (
  items: readonly JustAnimeSearchItem[],
  lookup: VideoProviderLookup
): number | null => {
  const candidates: SlugCandidate[] = []
  for (const item of items) {
    if (item.english) {
      candidates.push({
        slug: String(item.id),
        title: item.english,
        year: item.year,
      })
    }
    if (item.romaji && item.romaji !== item.english) {
      candidates.push({
        slug: String(item.id),
        title: item.romaji,
        year: item.year,
      })
    }
  }
  if (candidates.length === 0) return null

  const picked = pickSeries(candidates, {
    title: lookup.title,
    synonyms: lookup.synonyms,
  })
  return picked !== null ? asPositiveInt(picked) : null
}

const extractAvailableServers = (
  payload: unknown
): Record<VideoAudioTrack, string[]> | null => {
  const root = asRecord(payload)
  const servers = asRecord(root?.servers)
  if (servers === null) return null

  const byAudio: Record<VideoAudioTrack, string[]> = { sub: [], dub: [] }
  for (const name of PREFERRED_SERVERS) {
    const entry = asRecord(servers[name])
    if (entry === null) continue
    if (entry.sub === true) byAudio.sub.push(name)
    if (entry.dub === true) byAudio.dub.push(name)
  }
  return byAudio
}

const formatServerName = (server: string, audio: VideoAudioTrack): string => {
  const label = server.charAt(0).toUpperCase() + server.slice(1)
  return `JustAnime ${label} (${audio.toUpperCase()})`
}

export class JustAnimeProvider implements VideoSourceProvider {
  readonly id = 'justanime' as const

  private readonly apiOrigin: string
  private readonly siteOrigin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly anilistIdCache = new Map<string, number>()

  constructor(options: JustAnimeProviderOptions = {}) {
    this.apiOrigin = (options.apiOrigin ?? DEFAULT_API_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.siteOrigin = (options.siteOrigin ?? DEFAULT_SITE_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('justanime')
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchJson(url: string): Promise<unknown | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
          Origin: this.siteOrigin,
          Referer: `${this.siteOrigin}/`,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.json()
    } catch {
      return null
    }
  }

  private async resolveAnilistId(
    lookup: VideoProviderLookup
  ): Promise<number | null> {
    if (lookup.anilistId != null && lookup.anilistId > 0) {
      return lookup.anilistId
    }

    const title =
      lookup.title?.trim() ||
      lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
    if (!title) return null

    const cacheKey =
      lookup.malId != null && lookup.malId > 0
        ? `mal:${lookup.malId}`
        : `title:${title.toLowerCase()}`
    const cached = this.anilistIdCache.get(cacheKey)
    if (cached !== undefined) return cached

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
      const payload = await this.fetchJson(
        `${this.apiOrigin}/search?query=${encodeURIComponent(query)}`
      )
      if (payload === null) continue
      const items = extractSearchItems(payload)
      if (items.length === 0) continue
      const id = pickMatchingAnilistId(items, lookup)
      if (id !== null) {
        this.anilistIdCache.set(cacheKey, id)
        return id
      }
    }

    return null
  }

  private extractAudioTrack(
    serverPayload: Record<string, unknown>,
    serverName: string,
    audio: VideoAudioTrack
  ): {
    readonly source: NormalizedVideoSource
    readonly subtitles: readonly NormalizedSubtitleTrack[]
  } | null {
    const block = asRecord(serverPayload[audio])
    if (block === null) return null

    const best = pickBestSource(parseRawSources(block.sources))
    if (best === null) return null

    const headers = sanitizeHeaders(block.headers)
    const skipTimes = isMegaPlayStream(serverName, headers)
      ? parseSkipTimes(block.intro, block.outro)
      : undefined

    const source: NormalizedVideoSource = {
      provider: 'justanime',
      serverName: formatServerName(serverName, audio),
      audio,
      format: best.format,
      quality: best.quality,
      src: best.url,
      headers,
      priority: JUSTANIME_PRIORITY,
      audioLanguage: audio === 'sub' ? 'ja' : 'en',
      hardsubLanguage: null,
      ...(skipTimes && { skipTimes }),
    }

    const subtitles: NormalizedSubtitleTrack[] = parseSubtitles(
      block.subtitles
    ).map((track) => ({
      provider: 'justanime',
      language: track.label,
      label: track.label,
      src: track.file,
    }))

    return { source, subtitles }
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const modes = resolveModes(lookup.preferredAudio)
      if (modes.length === 0) return EMPTY_RESULT

      if (!Number.isFinite(lookup.episodeNumber) || lookup.episodeNumber <= 0) {
        return EMPTY_RESULT
      }

      const anilistId = await this.resolveAnilistId(lookup)
      if (anilistId === null) return EMPTY_RESULT

      const serversPayload = await this.fetchJson(
        `${this.apiOrigin}/watch/${anilistId}/episode/${lookup.episodeNumber}/servers`
      )
      const available =
        serversPayload !== null ? extractAvailableServers(serversPayload) : null

      const serversByAudio: Record<VideoAudioTrack, readonly string[]> =
        available ?? { sub: ['momo'], dub: ['momo'] }

      const serverCache = new Map<string, Record<string, unknown> | null>()
      const getServerPayload = async (
        server: string
      ): Promise<Record<string, unknown> | null> => {
        if (serverCache.has(server)) return serverCache.get(server) ?? null
        const raw = await this.fetchJson(
          `${this.apiOrigin}/watch/${anilistId}/episode/${lookup.episodeNumber}/${encodeURIComponent(server)}`
        )
        const record = asRecord(raw)
        serverCache.set(server, record)
        return record
      }

      const sources: NormalizedVideoSource[] = []
      const subtitles: NormalizedSubtitleTrack[] = []
      const seenSubtitles = new Set<string>()

      for (const audio of modes) {
        for (const server of serversByAudio[audio]) {
          const payload = await getServerPayload(server)
          if (payload === null) continue
          const extracted = this.extractAudioTrack(payload, server, audio)
          if (extracted === null) continue
          sources.push(extracted.source)
          for (const track of extracted.subtitles) {
            if (seenSubtitles.has(track.src)) continue
            seenSubtitles.add(track.src)
            subtitles.push(track)
          }
          break
        }
      }

      return sources.length > 0 ? { sources, subtitles } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
