import { createRoutedFetch } from './provider-routes.js'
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

const DEFAULT_ANIMEKAI_ORIGIN = 'https://animekai.to'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const ANIMEKAI_PRIORITY = 17

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface AnimeKaiProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface ServerEntry {
  readonly audio: VideoAudioTrack
  readonly lid: string
  readonly name: string
}

interface MediaPayload {
  readonly sources: readonly RawMediaSource[]
  readonly tracks: readonly RawMediaTrack[]
}

interface RawMediaSource {
  readonly file: string
  readonly type?: string
  readonly label?: string
}

interface RawMediaTrack {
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
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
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

const extractAttr = (tag: string, name: string): string | null => {
  const match = new RegExp(`\\b${name}=["']([^"']+)["']`, 'i').exec(tag)
  return match?.[1] ? decodeHtmlEntities(match[1]).trim() : null
}

const stripTags = (html: string): string =>
  decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

const extractSearchCandidates = (html: string): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  const seen = new Set<string>()

  const pushCandidate = (slug: string, rawTitle: string | null): void => {
    if (!rawTitle) return
    const title = rawTitle.trim()
    if (!title) return
    const key = `${slug}\0${title.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ slug, title })
  }

  for (const match of html.matchAll(
    /<a\b([^>]*href=["']\/watch\/([^"'/?#]+)["'][^>]*)>([\s\S]*?)<\/a>/gi
  )) {
    const attrs = match[1] ?? ''
    const slug = match[2] ?? ''
    const inner = match[3] ?? ''
    if (!slug) continue

    const titleAttr = extractAttr(attrs, 'title')
    if (titleAttr) pushCandidate(slug, titleAttr)

    const classAttr = extractAttr(attrs, 'class') ?? ''
    const innerText = stripTags(inner)
    if (innerText && (/\btitle\b/i.test(classAttr) || !titleAttr)) {
      pushCandidate(slug, innerText)
    }
  }

  return candidates
}

const extractAnimeId = (html: string): string | null => {
  const match = /\bdata-id=["']([^"']+)["']/i.exec(html)
  return match?.[1]?.trim() || null
}

const extractEpisodeToken = (
  html: string,
  episodeNumber: number
): string | null => {
  const target = String(episodeNumber)
  for (const match of html.matchAll(/<a\b([^>]*)>/gi)) {
    const attrs = match[1] ?? ''
    const num = extractAttr(attrs, 'num') ?? extractAttr(attrs, 'data-num')
    if (num !== target) continue
    const token =
      extractAttr(attrs, 'token') ?? extractAttr(attrs, 'data-token')
    if (token) return token
  }
  return null
}

const extractServers = (html: string): ServerEntry[] => {
  const servers: ServerEntry[] = []
  const blockPattern =
    /<div\b([^>]*\bclass=["'][^"']*\bserver-items\b[^"']*["'][^>]*)>([\s\S]*?)<\/div>/gi

  for (const block of html.matchAll(blockPattern)) {
    const attrs = block[1] ?? ''
    const body = block[2] ?? ''
    const dataId = (extractAttr(attrs, 'data-id') ?? '').toLowerCase()
    const audio: VideoAudioTrack | null =
      dataId === 'sub' || dataId === 'softsub'
        ? 'sub'
        : dataId === 'dub'
          ? 'dub'
          : null
    if (audio === null) continue

    for (const span of body.matchAll(
      /<span\b([^>]*\bclass=["'][^"']*\bserver\b[^"']*["'][^>]*)>([\s\S]*?)<\/span>/gi
    )) {
      const spanAttrs = span[1] ?? ''
      const lid = extractAttr(spanAttrs, 'data-lid')
      if (!lid) continue
      const name = stripTags(span[2] ?? '') || 'Server'
      servers.push({ audio, lid, name })
    }
  }

  return servers
}

const parseRawSources = (value: unknown): RawMediaSource[] => {
  const list = Array.isArray(value) ? value : value != null ? [value] : []
  const sources: RawMediaSource[] = []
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

const parseRawTracks = (value: unknown): RawMediaTrack[] => {
  if (!Array.isArray(value)) return []
  const tracks: RawMediaTrack[] = []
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

const parseMediaPayload = (raw: unknown): MediaPayload => {
  const root = asRecord(raw)
  if (root === null) return { sources: [], tracks: [] }

  let container: Record<string, unknown> = root
  if (typeof root.result === 'string') {
    try {
      const parsed = asRecord(JSON.parse(root.result))
      if (parsed !== null) container = parsed
    } catch {
      // Keep root
    }
  } else {
    const nested = asRecord(root.result)
    if (nested !== null) container = nested
  }

  return {
    sources: parseRawSources(container.sources),
    tracks: parseRawTracks(container.tracks),
  }
}

const pickBestSource = (
  sources: readonly RawMediaSource[]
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

const deriveMediaEndpoint = (
  embedUrl: string
): { readonly mediaUrl: string; readonly embedOrigin: string } | null => {
  try {
    const parsed = new URL(embedUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const match = /^\/(?:e|embed)\/([^/?#]+)/i.exec(parsed.pathname)
    if (!match?.[1]) return null
    return {
      mediaUrl: `${parsed.origin}/media/${match[1]}`,
      embedOrigin: parsed.origin,
    }
  } catch {
    return null
  }
}

const extractEmbedUrlFromLinkResult = (result: unknown): string | null => {
  if (typeof result === 'string') {
    const trimmed = result.trim()
    if (isHttpUrl(trimmed)) return trimmed
    try {
      const parsed = asRecord(JSON.parse(trimmed))
      const url = asNonEmptyString(parsed?.url)
      if (url && isHttpUrl(url)) return url
    } catch {
      return null
    }
    return null
  }
  const record = asRecord(result)
  const url = asNonEmptyString(record?.url)
  return url && isHttpUrl(url) ? url : null
}

export class AnimeKaiProvider implements VideoSourceProvider {
  readonly id = 'animekai' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()
  private readonly animeIdCache = new Map<string, string>()

  constructor(options: AnimeKaiProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIMEKAI_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('animekai')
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

  private async resolveWatchSlug(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey =
      lookup.anilistId != null && lookup.anilistId > 0
        ? `anilist:${lookup.anilistId}`
        : lookup.malId != null && lookup.malId > 0
          ? `mal:${lookup.malId}`
          : `title:${title.toLowerCase()}`
    const cached = this.slugCache.get(cacheKey)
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
      const html = await this.fetchText(
        `${this.origin}/browser?keyword=${encodeURIComponent(query)}`
      )
      if (html === null) continue
      const slug = pickSeries(extractSearchCandidates(html), {
        title: lookup.title,
        synonyms: lookup.synonyms,
      })
      if (slug !== null) {
        this.slugCache.set(cacheKey, slug)
        return slug
      }
    }
    return null
  }

  private async resolveAnimeId(slug: string): Promise<string | null> {
    const cached = this.animeIdCache.get(slug)
    if (cached !== undefined) return cached

    const html = await this.fetchText(`${this.origin}/watch/${slug}`, {
      Referer: `${this.origin}/`,
    })
    if (html === null) return null
    const animeId = extractAnimeId(html)
    if (animeId !== null) {
      this.animeIdCache.set(slug, animeId)
    }
    return animeId
  }

  private async resolveServerMedia(
    server: ServerEntry,
    watchUrl: string
  ): Promise<{
    readonly source: NormalizedVideoSource
    readonly subtitles: readonly NormalizedSubtitleTrack[]
  } | null> {
    const viewJson = await this.fetchJson(
      `${this.origin}/ajax/links/view?id=${encodeURIComponent(server.lid)}`,
      {
        Referer: watchUrl,
        'X-Requested-With': 'XMLHttpRequest',
      }
    )
    const viewRecord = asRecord(viewJson)
    if (viewRecord === null || viewRecord.result == null) return null

    let payload: MediaPayload
    let refererHeader: string

    const embedUrl = extractEmbedUrlFromLinkResult(viewRecord.result)
    if (embedUrl !== null) {
      const derived = deriveMediaEndpoint(embedUrl)
      if (derived === null) return null
      const mediaJson = await this.fetchJson(
        derived.mediaUrl,
        { Referer: embedUrl },
        true
      )
      if (mediaJson === null) return null
      payload = parseMediaPayload(mediaJson)
      refererHeader = `${derived.embedOrigin}/`
    } else {
      payload = parseMediaPayload(viewRecord)
      refererHeader = `${this.origin}/`
    }

    const best = pickBestSource(payload.sources)
    if (best === null) return null

    const audioTag = server.audio.toUpperCase()
    const source: NormalizedVideoSource = {
      provider: 'animekai',
      serverName: `AnimeKai ${server.name} (${audioTag})`,
      audio: server.audio,
      format: best.format,
      quality: best.quality,
      src: best.file,
      headers: { Referer: refererHeader },
      priority: ANIMEKAI_PRIORITY,
      audioLanguage: server.audio === 'sub' ? 'ja' : 'en',
      hardsubLanguage: null,
    }

    const subtitles: NormalizedSubtitleTrack[] = payload.tracks.map(
      (track) => ({
        provider: 'animekai',
        language: track.label,
        label: track.label,
        src: track.file,
      })
    )

    return { source, subtitles }
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const modes = resolveModes(lookup.preferredAudio)
      if (modes.length === 0) return EMPTY_RESULT

      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const slug = await this.resolveWatchSlug(lookup, title)
      if (slug === null) return EMPTY_RESULT

      const animeId = await this.resolveAnimeId(slug)
      if (animeId === null) return EMPTY_RESULT

      const watchUrl = `${this.origin}/watch/${slug}`
      const ajaxHeaders = {
        Referer: watchUrl,
        'X-Requested-With': 'XMLHttpRequest',
      }

      const episodesJson = await this.fetchJson(
        `${this.origin}/ajax/episodes/list?ani_id=${encodeURIComponent(animeId)}`,
        ajaxHeaders
      )
      const episodesHtml = asNonEmptyString(asRecord(episodesJson)?.result)
      if (episodesHtml === null) return EMPTY_RESULT

      const epToken = extractEpisodeToken(episodesHtml, lookup.episodeNumber)
      if (epToken === null) return EMPTY_RESULT

      const serversJson = await this.fetchJson(
        `${this.origin}/ajax/links/list?token=${encodeURIComponent(epToken)}`,
        ajaxHeaders
      )
      const serversHtml = asNonEmptyString(asRecord(serversJson)?.result)
      if (serversHtml === null) return EMPTY_RESULT

      const allServers = extractServers(serversHtml)
      if (allServers.length === 0) return EMPTY_RESULT

      const sources: NormalizedVideoSource[] = []
      const subtitles: NormalizedSubtitleTrack[] = []
      const seenSubtitles = new Set<string>()

      for (const audio of modes) {
        const audioServers = allServers.filter((entry) => entry.audio === audio)
        for (const server of audioServers) {
          const resolved = await this.resolveServerMedia(server, watchUrl)
          if (resolved === null) continue
          sources.push(resolved.source)
          for (const track of resolved.subtitles) {
            if (seenSubtitles.has(track.src)) continue
            seenSubtitles.add(track.src)
            subtitles.push(track)
          }
          break
        }
      }

      return { sources, subtitles }
    } catch {
      return EMPTY_RESULT
    }
  }
}
