import { createRoutedFetch } from './provider-routes.js'
import { parseSkipTimes } from './skip-times.js'
import {
  type SlugCandidate,
  decodeHtmlEntities,
  pickSeries,
} from './spanish-slug-match.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
  VideoStreamFormat,
} from './types.js'

const DEFAULT_NINEANIME_ORIGIN = 'https://9anime.mov'
const DEFAULT_MEGAPLAY_ORIGIN = 'https://megaplay.buzz'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const MEGAPLAY_ENC_KEY = 'i?LMTAx0Q6,:}50U'
const MEGAPLAY_ENC_IV = "W0;27ToaUpl_P%'c"
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const NINEANIME_PRIORITY = 18

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface NineAnimeProviderOptions {
  readonly origin?: string
  readonly megaplayOrigin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface RawSource {
  readonly file: string
  readonly type?: string
  readonly label?: string
}

interface RawTrack {
  readonly file: string
  readonly label: string
  readonly kind: string
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const asNonEmptyString = (value: unknown): string | null => {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return null
}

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

const parseYear = (raw: unknown): number | null => {
  if (typeof raw === 'number' && raw >= 1900 && raw <= 2100) return raw
  if (typeof raw === 'string') {
    const match = /\b((?:19|20)\d{2})\b/.exec(raw)
    if (match?.[1]) return Number(match[1])
  }
  return null
}

const extractSearchCandidates = (body: unknown): SlugCandidate[] => {
  const entries = Array.isArray(body)
    ? body
    : (asRecord(body)?.results as unknown)
  if (!Array.isArray(entries)) return []

  const candidates: SlugCandidate[] = []
  for (const item of entries) {
    const record = asRecord(item)
    if (record === null) continue
    const pathUrl = asNonEmptyString(record.url)
    const id =
      pathUrl && pathUrl.startsWith('/') ? pathUrl : asNonEmptyString(record.id)
    const title = asNonEmptyString(record.title)
    if (!id || !title) continue
    candidates.push({
      slug: id,
      title,
      year: parseYear(record.releaseDate ?? record.year),
    })
  }
  return candidates
}

const extractEpisodeIdFromJson = (
  body: unknown,
  episodeNumber: number
): string | null => {
  const list = Array.isArray(body)
    ? body
    : (asRecord(body)?.episodes ?? asRecord(body)?.results)
  if (!Array.isArray(list)) return null

  for (const item of list) {
    const record = asRecord(item)
    if (record === null) continue
    const rawNum =
      record.number ?? record.episodeNumber ?? record.epNum ?? record.ep_num
    const num =
      typeof rawNum === 'number'
        ? rawNum
        : typeof rawNum === 'string' && rawNum.trim() !== ''
          ? Number(rawNum)
          : Number.NaN
    if (num !== episodeNumber) continue
    const id =
      asNonEmptyString(record.id) ??
      asNonEmptyString(record.epId) ??
      asNonEmptyString(record.episodeId)
    if (id) return id
  }
  return null
}

const extractAttr = (tag: string, name: string): string | null => {
  const match = new RegExp(`\\b${name}=["']([^"']+)["']`, 'i').exec(tag)
  return match?.[1] ? decodeHtmlEntities(match[1]).trim() : null
}

const extractEpisodeIdFromHtml = (
  raw: string,
  episodeNumber: number
): string | null => {
  let html = raw
  if (raw.trimStart().startsWith('{')) {
    try {
      const parsed = asRecord(JSON.parse(raw))
      const wrapped =
        asNonEmptyString(parsed?.html) ?? asNonEmptyString(parsed?.result)
      if (wrapped !== null) html = wrapped
    } catch {
      // Treat as raw HTML
    }
  }

  const target = String(episodeNumber)
  for (const match of html.matchAll(/<a\b([^>]*)>/gi)) {
    const attrs = match[1] ?? ''
    const num =
      extractAttr(attrs, 'data-number') ?? extractAttr(attrs, 'data-num')
    if (num !== target) continue
    const id = extractAttr(attrs, 'data-id')
    if (id) return id
  }
  return null
}

const extractMediaId = (html: string): string | null => {
  const match = /\bdata-id=["']([^"']+)["']/i.exec(html)
  return match?.[1]?.trim() || null
}

const padKeyBytes = (
  value: string,
  length: number
): Uint8Array<ArrayBuffer> => {
  const encoded = new TextEncoder().encode(value)
  const out = new Uint8Array(new ArrayBuffer(length))
  out.set(encoded.subarray(0, Math.min(length, encoded.length)))
  return out
}

const decodeBase64Url = (value: string): Uint8Array<ArrayBuffer> => {
  let normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const rem = normalized.length % 4
  if (rem !== 0) normalized += '===='.slice(rem)
  const binary = atob(normalized)
  const out = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

/** Decrypts MegaPlay's AES-256-CBC `enc` payload into a raw source object. */
export const decryptMegaPlayEnc = async (
  enc: string
): Promise<RawSource | null> => {
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      padKeyBytes(MEGAPLAY_ENC_KEY, 32),
      { name: 'AES-CBC' },
      false,
      ['decrypt']
    )
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-CBC', iv: padKeyBytes(MEGAPLAY_ENC_IV, 16) },
      key,
      decodeBase64Url(enc)
    )
    const parsed = asRecord(JSON.parse(new TextDecoder().decode(decrypted)))
    if (parsed === null) return null
    const file = asNonEmptyString(parsed.file) ?? asNonEmptyString(parsed.url)
    if (!file || !isHttpUrl(file)) return null
    return {
      file,
      type: asNonEmptyString(parsed.type) ?? undefined,
      label:
        asNonEmptyString(parsed.label) ??
        asNonEmptyString(parsed.quality) ??
        undefined,
    }
  } catch {
    return null
  }
}

const extractMegaPlayUrlsFromWatchHtml = (
  html: string,
  megaplayOrigin: string
): Partial<Record<VideoAudioTrack, string>> => {
  const byAudio: Partial<Record<VideoAudioTrack, string>> = {}
  let fallbackEpId: string | null = null
  let fallbackTemplate: string | null = null

  for (const match of html.matchAll(/\bdata-url=["']([^"']+)["']/gi)) {
    const rawUrl = decodeHtmlEntities(match[1] ?? '').trim()
    if (!isHttpUrl(rawUrl)) continue

    if (rawUrl.startsWith(`${megaplayOrigin}/stream/`)) {
      const audioMatch = /\/(sub|dub)(?:[?#]|$)/i.exec(rawUrl)
      if (audioMatch?.[1]) {
        const audio = audioMatch[1].toLowerCase() as VideoAudioTrack
        if (byAudio[audio] === undefined) byAudio[audio] = rawUrl
        if (fallbackTemplate === null) fallbackTemplate = rawUrl
      }
      continue
    }

    const epParam = /[?&]ep=(\d+)\b/i.exec(rawUrl)
    if (epParam?.[1] && fallbackEpId === null) {
      fallbackEpId = epParam[1]
    }
  }

  for (const audio of ['sub', 'dub'] as const) {
    if (byAudio[audio] !== undefined) continue
    if (fallbackEpId !== null) {
      byAudio[audio] =
        `${megaplayOrigin}/stream/s-2/${encodeURIComponent(fallbackEpId)}/${audio}`
    } else if (fallbackTemplate !== null) {
      byAudio[audio] = fallbackTemplate.replace(
        /\/(sub|dub)(?=[?#]|$)/i,
        `/${audio}`
      )
    }
  }

  return byAudio
}

const detectFormat = (url: string, typeHint?: string): VideoStreamFormat => {
  const hint = typeHint?.trim().toLowerCase() ?? ''
  if (hint === 'hls' || hint.includes('mpegurl') || hint === 'm3u8') {
    return 'hls'
  }
  if (hint === 'mp4' || hint === 'video/mp4') return 'mp4'
  if (hint === 'webm' || hint === 'video/webm') return 'webm'

  try {
    const pathname = new URL(url).pathname.toLowerCase()
    if (pathname.endsWith('.m3u8') || pathname.includes('.m3u8')) return 'hls'
    if (pathname.endsWith('.mp4')) return 'mp4'
    if (pathname.endsWith('.webm')) return 'webm'
  } catch {
    // Fall through to default
  }
  return 'hls'
}

const normalizeQuality = (raw: string | undefined): string | null => {
  if (!raw) return null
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

const parseRawSources = (value: unknown): RawSource[] => {
  const list = Array.isArray(value) ? value : value != null ? [value] : []
  const sources: RawSource[] = []
  for (const item of list) {
    const record = asRecord(item)
    if (record === null) continue
    const file = asNonEmptyString(record.file) ?? asNonEmptyString(record.url)
    if (!file || !isHttpUrl(file)) continue
    sources.push({
      file,
      type: asNonEmptyString(record.type) ?? undefined,
      label:
        asNonEmptyString(record.label) ??
        asNonEmptyString(record.quality) ??
        undefined,
    })
  }
  return sources
}

const parseRawTracks = (value: unknown): RawTrack[] => {
  if (!Array.isArray(value)) return []
  const tracks: RawTrack[] = []
  for (const item of value) {
    const record = asRecord(item)
    if (record === null) continue
    const kind = (asNonEmptyString(record.kind) ?? '').toLowerCase()
    if (kind !== 'captions' && kind !== 'subtitles') continue
    const file = asNonEmptyString(record.file) ?? asNonEmptyString(record.url)
    const label =
      asNonEmptyString(record.label) ?? asNonEmptyString(record.lang)
    if (!file || !isHttpUrl(file) || !label) continue
    tracks.push({ file, label, kind })
  }
  return tracks
}

const pickBestSource = (
  sources: readonly RawSource[]
): {
  readonly file: string
  readonly format: VideoStreamFormat
  readonly quality: string | null
} | null => {
  let best: {
    readonly file: string
    readonly format: VideoStreamFormat
    readonly quality: string | null
    readonly score: number
  } | null = null

  for (const entry of sources) {
    const format = detectFormat(entry.file, entry.type)
    const quality = normalizeQuality(entry.label)
    const formatBonus = format === 'hls' ? 10_000 : format === 'mp4' ? 5_000 : 0
    const score = formatBonus + resolutionScore(quality)
    if (best === null || score > best.score) {
      best = { file: entry.file, format, quality, score }
    }
  }

  if (best === null) return null
  return { file: best.file, format: best.format, quality: best.quality }
}

export class NineAnimeProvider implements VideoSourceProvider {
  readonly id = 'nineanime' as const

  private readonly origin: string
  private readonly megaplayOrigin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly animeIdCache = new Map<string, string>()

  constructor(options: NineAnimeProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_NINEANIME_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.megaplayOrigin = (
      options.megaplayOrigin ?? DEFAULT_MEGAPLAY_ORIGIN
    ).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('nineanime')
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(
    url: string,
    headers: Record<string, string> = {},
    useEmbedFetch = false
  ): Promise<string | null> {
    const fetcher = useEmbedFetch ? this.embedFetchImpl : this.fetchImpl
    try {
      const response = await fetcher(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          ...headers,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  private async fetchJson(
    url: string,
    headers: Record<string, string> = {},
    useEmbedFetch = false
  ): Promise<unknown | null> {
    const text = await this.fetchText(url, headers, useEmbedFetch)
    if (text === null) return null
    try {
      return JSON.parse(text) as unknown
    } catch {
      return null
    }
  }

  private async resolveAnimeId(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey =
      lookup.anilistId != null && lookup.anilistId > 0
        ? `anilist:${lookup.anilistId}`
        : lookup.malId != null && lookup.malId > 0
          ? `mal:${lookup.malId}`
          : `title:${title.toLowerCase()}`
    const cached = this.animeIdCache.get(cacheKey)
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
      const json = await this.fetchJson(
        `${this.origin}/api/search?q=${encodeURIComponent(query)}`
      )
      if (json === null) continue
      const animeId = pickSeries(extractSearchCandidates(json), {
        title: lookup.title,
        synonyms: lookup.synonyms,
      })
      if (animeId !== null) {
        this.animeIdCache.set(cacheKey, animeId)
        return animeId
      }
    }
    return null
  }

  private async resolveEmbedUrls(
    animeId: string,
    episodeNumber: number
  ): Promise<Partial<Record<VideoAudioTrack, string>>> {
    if (animeId.startsWith('/')) {
      const watchHtml = await this.fetchText(
        `${this.origin}${animeId}-ep-${episodeNumber}`,
        { Referer: `${this.origin}/` }
      )
      if (watchHtml !== null) {
        const extracted = extractMegaPlayUrlsFromWatchHtml(
          watchHtml,
          this.megaplayOrigin
        )
        if (extracted.sub !== undefined || extracted.dub !== undefined) {
          return extracted
        }
      }
      return {}
    }

    const epId = await this.resolveEpisodeId(animeId, episodeNumber)
    if (epId === null) return {}
    return {
      sub: `${this.megaplayOrigin}/stream/s-2/${encodeURIComponent(epId)}/sub`,
      dub: `${this.megaplayOrigin}/stream/s-2/${encodeURIComponent(epId)}/dub`,
    }
  }

  private async resolveEpisodeId(
    animeId: string,
    episodeNumber: number
  ): Promise<string | null> {
    const apiJson = await this.fetchJson(
      `${this.origin}/api/episodes/${encodeURIComponent(animeId)}`
    )
    if (apiJson !== null) {
      const fromJson = extractEpisodeIdFromJson(apiJson, episodeNumber)
      if (fromJson !== null) return fromJson
    }

    const html = await this.fetchText(
      `${this.origin}/ajax/episode/list/${encodeURIComponent(animeId)}`,
      {
        Referer: `${this.origin}/`,
        'X-Requested-With': 'XMLHttpRequest',
      }
    )
    if (html === null) return null
    return extractEpisodeIdFromHtml(html, episodeNumber)
  }

  private async resolveMegaPlayStream(
    embedUrl: string,
    audio: VideoAudioTrack
  ): Promise<{
    readonly source: NormalizedVideoSource
    readonly subtitles: readonly NormalizedSubtitleTrack[]
  } | null> {
    const embedHtml = await this.fetchText(
      embedUrl,
      { Referer: `${this.origin}/` },
      true
    )
    if (embedHtml === null) return null

    const mediaId = extractMediaId(embedHtml)
    if (mediaId === null) return null

    const sourcesJson = await this.fetchJson(
      `${this.megaplayOrigin}/stream/getSources?id=${encodeURIComponent(mediaId)}`,
      {
        Referer: `${this.megaplayOrigin}/`,
        'X-Requested-With': 'XMLHttpRequest',
      },
      true
    )
    const record = asRecord(sourcesJson)
    if (record === null) return null

    const rawSources = parseRawSources(record.sources)
    if (rawSources.length === 0 && typeof record.enc === 'string') {
      const decrypted = await decryptMegaPlayEnc(record.enc)
      if (decrypted !== null) rawSources.push(decrypted)
    }

    const best = pickBestSource(rawSources)
    if (best === null) return null

    const skipTimes = parseSkipTimes(record.intro, record.outro)
    const audioTag = audio.toUpperCase()
    const source: NormalizedVideoSource = {
      provider: 'nineanime',
      serverName: `9Anime MegaPlay (${audioTag})`,
      audio,
      format: best.format,
      quality: best.quality,
      src: best.file,
      headers: { Referer: `${this.megaplayOrigin}/` },
      priority: NINEANIME_PRIORITY,
      audioLanguage: audio === 'sub' ? 'ja' : 'en',
      hardsubLanguage: null,
      ...(skipTimes && { skipTimes }),
    }

    const subtitles: NormalizedSubtitleTrack[] = parseRawTracks(
      record.tracks
    ).map((track) => ({
      provider: 'nineanime',
      language: track.label,
      label: track.label,
      src: track.file,
    }))

    return { source, subtitles }
  }

  private async resolveFromUrls(
    embedUrls: Partial<Record<VideoAudioTrack, string>>,
    modes: readonly VideoAudioTrack[]
  ): Promise<VideoProviderResult> {
    const sources: NormalizedVideoSource[] = []
    const subtitles: NormalizedSubtitleTrack[] = []
    const seenSubtitles = new Set<string>()

    for (const audio of modes) {
      const embedUrl = embedUrls[audio]
      if (!embedUrl) continue
      const resolved = await this.resolveMegaPlayStream(embedUrl, audio)
      if (resolved === null) continue
      sources.push(resolved.source)
      for (const track of resolved.subtitles) {
        if (seenSubtitles.has(track.src)) continue
        seenSubtitles.add(track.src)
        subtitles.push(track)
      }
    }

    return { sources, subtitles }
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const modes = resolveModes(lookup.preferredAudio)
      if (modes.length === 0) return EMPTY_RESULT

      if (lookup.malId != null && lookup.malId > 0) {
        const malUrls: Partial<Record<VideoAudioTrack, string>> = {}
        for (const audio of modes) {
          malUrls[audio] =
            `${this.megaplayOrigin}/stream/mal/${lookup.malId}/${lookup.episodeNumber}/${audio}`
        }
        const direct = await this.resolveFromUrls(malUrls, modes)
        if (direct.sources.length > 0) return direct
      }

      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const animeId = await this.resolveAnimeId(lookup, title)
      if (animeId === null) return EMPTY_RESULT

      const embedUrls = await this.resolveEmbedUrls(
        animeId,
        lookup.episodeNumber
      )
      return await this.resolveFromUrls(embedUrls, modes)
    } catch {
      return EMPTY_RESULT
    }
  }
}
