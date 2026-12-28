import { decryptMegaPlayEnc } from './nineanime-provider.js'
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

const DEFAULT_ANIYAN_ORIGIN = 'https://aniyan.to'
const DEFAULT_MEGAPLAY_ORIGIN = 'https://megaplay.buzz'
const DEFAULT_TIMEOUT_MS = 8_000
export const ANIYAN_PRIORITY = 17
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface AniyanProviderOptions {
  readonly origin?: string
  readonly megaplayOrigin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface AniyanBrowseItem {
  readonly slug: string
  readonly title: string
  readonly alternative: string | null
  readonly year: number | null
  readonly malId: number | null
  readonly anilistId: number | null
}

interface AniyanChapter {
  readonly id: string
  readonly chapterNumber: number
}

interface AniyanServerLink {
  readonly name: string
  readonly link: string
}

interface RawStreamSource {
  readonly file: string
  readonly type?: string
  readonly label?: string
}

interface RawSubtitleTrack {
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

const parseHttpUrl = (value: unknown): URL | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed
      : null
  } catch {
    return null
  }
}

const inferStreamFormat = (
  url: string,
  declaredType?: string
): VideoStreamFormat => {
  const typeLower = declaredType?.toLowerCase() ?? ''
  if (typeLower.includes('hls') || typeLower.includes('mpegurl')) return 'hls'
  if (typeLower.includes('webm')) return 'webm'
  if (typeLower.includes('mp4')) return 'mp4'
  const lowerUrl = url.toLowerCase()
  if (lowerUrl.includes('.m3u8')) return 'hls'
  if (lowerUrl.includes('.webm')) return 'webm'
  if (lowerUrl.includes('.mp4')) return 'mp4'
  return 'hls'
}

const extractBrowseItems = (payload: unknown): AniyanBrowseItem[] => {
  const root = asRecord(payload)
  if (!root || !Array.isArray(root.anime)) return []

  const items: AniyanBrowseItem[] = []
  for (const entry of root.anime) {
    const item = asRecord(entry)
    if (!item) continue
    const slug = asNonEmptyString(item.slug)
    const title = asNonEmptyString(item.title)
    if (!slug || !title) continue
    items.push({
      slug,
      title,
      alternative: asNonEmptyString(item.alternative),
      year: asPositiveInt(item.year),
      malId: asPositiveInt(item.mal_id),
      anilistId: asPositiveInt(item.ani_id),
    })
  }
  return items
}

const extractChapters = (payload: unknown): AniyanChapter[] => {
  const root = asRecord(payload)
  if (!root) return []
  const animeEntry = Array.isArray(root.anime)
    ? asRecord(root.anime[0])
    : asRecord(root.anime)
  if (!animeEntry || !Array.isArray(animeEntry.chapters)) return []

  const chapters: AniyanChapter[] = []
  for (const entry of animeEntry.chapters) {
    const item = asRecord(entry)
    if (!item) continue
    const id =
      typeof item.id === 'number' && Number.isFinite(item.id)
        ? String(item.id)
        : asNonEmptyString(item.id)
    const chapterNumber = Number(item.chapter_number)
    if (!id || !Number.isFinite(chapterNumber) || chapterNumber <= 0) continue
    chapters.push({ id, chapterNumber })
  }
  return chapters
}

const extractServersByAudio = (
  payload: unknown
): Record<VideoAudioTrack, AniyanServerLink[]> => {
  const result: Record<VideoAudioTrack, AniyanServerLink[]> = {
    sub: [],
    dub: [],
  }
  const root = asRecord(payload)
  const servers = asRecord(root?.servers)
  if (!servers) return result

  for (const audio of ['sub', 'dub'] as const) {
    const list = servers[audio]
    if (!Array.isArray(list)) continue
    for (const entry of list) {
      const item = asRecord(entry)
      if (!item) continue
      const linkUrl = parseHttpUrl(item.link)
      if (!linkUrl) continue
      const name = asNonEmptyString(item.name) ?? 'MegaPlay'
      result[audio].push({ name, link: linkUrl.href })
    }
  }
  return result
}

const extractMediaId = (html: string): string | null => {
  const match = /\bdata-id=["']([^"']+)["']/i.exec(html)
  return match?.[1]?.trim() || null
}

const parseRawSources = (value: unknown): RawStreamSource[] => {
  const items = Array.isArray(value) ? value : value ? [value] : []
  const parsed: RawStreamSource[] = []
  for (const entry of items) {
    const record = asRecord(entry)
    if (!record) continue
    const fileUrl = parseHttpUrl(record.file ?? record.url)
    if (!fileUrl) continue
    parsed.push({
      file: fileUrl.href,
      type: asNonEmptyString(record.type) ?? undefined,
      label:
        asNonEmptyString(record.label) ??
        asNonEmptyString(record.quality) ??
        undefined,
    })
  }
  return parsed
}

const pickBestSource = (
  sources: readonly RawStreamSource[]
): {
  readonly file: string
  readonly format: VideoStreamFormat
  readonly quality: string | null
} | null => {
  if (sources.length === 0) return null
  const normalized = sources.map((source) => ({
    file: source.file,
    format: inferStreamFormat(source.file, source.type),
    quality: source.label ?? null,
  }))
  return (
    normalized.find((source) => source.format === 'hls') ??
    normalized[0] ??
    null
  )
}

const parseSubtitleTracks = (value: unknown): RawSubtitleTrack[] => {
  if (!Array.isArray(value)) return []
  const tracks: RawSubtitleTrack[] = []
  for (const entry of value) {
    const record = asRecord(entry)
    if (!record) continue
    const kind = asNonEmptyString(record.kind)?.toLowerCase()
    if (kind && kind !== 'captions' && kind !== 'subtitles') continue
    const fileUrl = parseHttpUrl(record.file)
    const label = asNonEmptyString(record.label)
    if (!fileUrl || !label) continue
    tracks.push({ file: fileUrl.href, label })
  }
  return tracks
}

const pickMatchingSlug = (
  items: readonly AniyanBrowseItem[],
  lookup: VideoProviderLookup
): string | null => {
  if (lookup.malId != null && lookup.malId > 0) {
    const malHit = items.find((item) => item.malId === lookup.malId)
    if (malHit) return malHit.slug
  }

  if (lookup.anilistId != null && lookup.anilistId > 0) {
    const anilistHit = items.find((item) => item.anilistId === lookup.anilistId)
    if (anilistHit) return anilistHit.slug
  }

  const primaryCandidates: SlugCandidate[] = items.map((item) => ({
    slug: item.slug,
    title: item.title,
    year: item.year,
  }))
  const primaryHit = pickSeries(primaryCandidates, {
    title: lookup.title,
    synonyms: lookup.synonyms,
  })
  if (primaryHit !== null) return primaryHit

  const altCandidates: SlugCandidate[] = items
    .filter((item): item is AniyanBrowseItem & { alternative: string } =>
      Boolean(item.alternative)
    )
    .map((item) => ({
      slug: item.slug,
      title: item.alternative,
      year: item.year,
    }))
  if (altCandidates.length === 0) return null
  return pickSeries(altCandidates, {
    title: lookup.title,
    synonyms: lookup.synonyms,
  })
}

export class AniyanProvider implements VideoSourceProvider {
  readonly id = 'aniyan' as const

  private readonly origin: string
  private readonly megaplayOrigin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()
  private readonly chaptersCache = new Map<string, readonly AniyanChapter[]>()

  constructor(options: AniyanProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIYAN_ORIGIN).replace(/\/+$/, '')
    this.megaplayOrigin = (
      options.megaplayOrigin ?? DEFAULT_MEGAPLAY_ORIGIN
    ).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('aniyan')
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchJson(
    url: string,
    extraHeaders: Record<string, string> = {},
    useEmbedFetch = false
  ): Promise<unknown | null> {
    try {
      const fetcher = useEmbedFetch ? this.embedFetchImpl : this.fetchImpl
      const response = await fetcher(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json',
          ...extraHeaders,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.json()
    } catch {
      return null
    }
  }

  private async fetchEmbedText(url: string): Promise<string | null> {
    try {
      const response = await this.embedFetchImpl(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Referer: `${this.origin}/`,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  private async resolveSeriesSlug(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey =
      lookup.malId != null && lookup.malId > 0
        ? `mal:${lookup.malId}`
        : lookup.anilistId != null && lookup.anilistId > 0
          ? `anilist:${lookup.anilistId}`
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
      const url = `${this.origin}/data/browse?keyword=${encodeURIComponent(query)}`
      const payload = await this.fetchJson(url)
      if (payload === null) continue
      const items = extractBrowseItems(payload)
      if (items.length === 0) continue
      const slug = pickMatchingSlug(items, lookup)
      if (slug !== null) {
        this.slugCache.set(cacheKey, slug)
        return slug
      }
    }

    return null
  }

  private async resolveChapterId(
    slug: string,
    episodeNumber: number
  ): Promise<string | null> {
    let chapters = this.chaptersCache.get(slug)
    if (chapters === undefined) {
      const payload = await this.fetchJson(
        `${this.origin}/data/anime?slug=${encodeURIComponent(slug)}`
      )
      if (payload === null) return null
      chapters = extractChapters(payload)
      if (chapters.length === 0) return null
      this.chaptersCache.set(slug, chapters)
    }

    const hit = chapters.find(
      (chapter) => chapter.chapterNumber === episodeNumber
    )
    return hit?.id ?? null
  }

  private async resolveMegaPlayServer(
    server: AniyanServerLink,
    audio: VideoAudioTrack
  ): Promise<{
    readonly source: NormalizedVideoSource
    readonly subtitles: readonly NormalizedSubtitleTrack[]
  } | null> {
    const embedHtml = await this.fetchEmbedText(server.link)
    if (embedHtml === null) return null

    const mediaId = extractMediaId(embedHtml)
    if (mediaId === null) return null

    const parsedEmbedUrl = parseHttpUrl(server.link)
    const embedOrigin = parsedEmbedUrl?.origin ?? this.megaplayOrigin
    const serverParam = parsedEmbedUrl?.searchParams.get('s')?.trim() ?? ''
    const querySuffix =
      serverParam && /^[a-z0-9_-]+$/i.test(serverParam)
        ? `&s=${encodeURIComponent(serverParam)}`
        : ''

    const sourcesJson = await this.fetchJson(
      `${embedOrigin}/stream/getSources?id=${encodeURIComponent(mediaId)}${querySuffix}`,
      {
        Referer: `${embedOrigin}/`,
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
    const source: NormalizedVideoSource = {
      provider: 'aniyan',
      serverName: `Aniyan ${server.name} (${audio.toUpperCase()})`,
      audio,
      format: best.format,
      quality: best.quality,
      src: best.file,
      headers: { Referer: `${embedOrigin}/` },
      priority: ANIYAN_PRIORITY,
      audioLanguage: audio === 'sub' ? 'ja' : 'en',
      hardsubLanguage: null,
      ...(skipTimes && { skipTimes }),
    }

    const subtitles: NormalizedSubtitleTrack[] = parseSubtitleTracks(
      record.tracks
    ).map((track) => ({
      provider: 'aniyan',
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
      const requestedAudio: VideoAudioTrack[] =
        lookup.preferredAudio !== undefined
          ? [...new Set(lookup.preferredAudio)].filter(
              (track): track is VideoAudioTrack =>
                track === 'sub' || track === 'dub'
            )
          : ['sub', 'dub']
      if (requestedAudio.length === 0) return EMPTY_RESULT

      if (!Number.isFinite(lookup.episodeNumber) || lookup.episodeNumber <= 0) {
        return EMPTY_RESULT
      }

      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const slug = await this.resolveSeriesSlug(lookup, title)
      if (slug === null) return EMPTY_RESULT

      const chapterId = await this.resolveChapterId(slug, lookup.episodeNumber)
      if (chapterId === null) return EMPTY_RESULT

      const serversPayload = await this.fetchJson(
        `${this.origin}/data/servers?chapter=${encodeURIComponent(chapterId)}`
      )
      if (serversPayload === null) return EMPTY_RESULT
      const serversByAudio = extractServersByAudio(serversPayload)

      const sources: NormalizedVideoSource[] = []
      const subtitles: NormalizedSubtitleTrack[] = []
      const seenSubtitles = new Set<string>()

      for (const audio of requestedAudio) {
        const serverList = serversByAudio[audio]
        for (const server of serverList) {
          const resolved = await this.resolveMegaPlayServer(server, audio)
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

      return sources.length > 0 ? { sources, subtitles } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
