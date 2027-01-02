import {
  type SlugCandidate,
  decodeHtmlEntities,
  normalizeTitle,
  pickSeries,
} from './spanish-slug-match.js'
import type {
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_ANIMEWORLD_ORIGIN = 'https://www.animeworld.ac'
const DEFAULT_TIMEOUT_MS = 8_000
export const ANIMEWORLD_PRIORITY = 36
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }
const ITA_TAG = /\s*\(\s*ita\s*\)\s*$/i

export interface AnimeWorldProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface SearchEntry extends SlugCandidate {
  readonly audio: VideoAudioTrack
}

interface EpisodeInfoResponse {
  readonly grabber?: unknown
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const extractSearchEntries = (html: string): SearchEntry[] => {
  const entries: SearchEntry[] = []
  const seen = new Set<string>()
  for (const match of html.matchAll(
    /<a\b([^>]*\bhref=["']\/play\/([^/"'?#]+)(?:\/[^"'?#]*)?["'][^>]*)>([\s\S]*?)<\/a>/gi
  )) {
    const attrs = match[1] ?? ''
    if (!/\bclass=["'][^"']*\bname\b[^"']*["']/i.test(attrs)) continue
    const slug = match[2]?.trim()
    if (!slug || seen.has(slug)) continue
    const rawText = decodeHtmlEntities(
      (match[3] ?? '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/gi, "'")
    )
      .replace(/\s+/g, ' ')
      .trim()
    const rawJtitle = /\bdata-jtitle=["']([^"']+)["']/i.exec(attrs)?.[1]
    const jtitle = rawJtitle
      ? decodeHtmlEntities(rawJtitle.replace(/&#x27;/gi, "'"))
          .replace(/\s+/g, ' ')
          .trim()
      : ''
    if (!rawText && !jtitle) continue
    seen.add(slug)
    const isDub =
      ITA_TAG.test(rawText) ||
      ITA_TAG.test(jtitle) ||
      /-ita\.[a-z0-9]+$/i.test(slug)
    const audio: VideoAudioTrack = isDub ? 'dub' : 'sub'
    const titles = new Set<string>()
    for (const candidate of [rawText, jtitle]) {
      const cleaned = candidate.replace(ITA_TAG, '').trim()
      if (cleaned) titles.add(cleaned)
    }
    for (const title of titles) {
      entries.push({ slug, title, audio })
    }
  }
  return entries
}

const extractEpisodeId = (
  html: string,
  episodeNumber: number
): string | null => {
  const target = String(episodeNumber)
  for (const tag of html.matchAll(/<a\b[^>]*>/gi)) {
    const attrs = tag[0]
    const num = /\bdata-episode-num=["']([^"']+)["']/i.exec(attrs)?.[1]?.trim()
    if (num !== target) continue
    const id = /\bdata-id=["']([A-Za-z0-9_-]+)["']/i.exec(attrs)?.[1]?.trim()
    if (id) return id
  }
  return null
}

/**
 * AnimeWorld (it): Italian dub (`ITA`) and hardsub (`SUB ITA`) MP4 provider
 * backed by `www.animeworld.ac` and `/api/episode/info?id=`.
 */
export class AnimeWorldProvider implements VideoSourceProvider {
  readonly id = 'animeworld' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<
    string,
    Partial<Record<VideoAudioTrack, string>>
  >()

  constructor(options: AnimeWorldProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIMEWORLD_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(url: string): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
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

  private async resolveSlugs(
    lookup: VideoProviderLookup,
    title: string,
    wanted: readonly VideoAudioTrack[]
  ): Promise<Partial<Record<VideoAudioTrack, string>>> {
    const cacheKey =
      lookup.anilistId != null && lookup.anilistId > 0
        ? `anilist:${lookup.anilistId}`
        : lookup.malId != null && lookup.malId > 0
          ? `mal:${lookup.malId}`
          : `title:${normalizeTitle(title)}`
    const cached = this.slugCache.get(cacheKey)
    if (cached && wanted.every((audio) => cached[audio] !== undefined)) {
      return cached
    }

    const queries = [title]
    for (const synonym of lookup.synonyms ?? []) {
      if (queries.length > MAX_FALLBACK_SYNONYM_QUERIES) break
      const trimmed = synonym.trim()
      if (trimmed && hasLatinCharacters(trimmed) && !queries.includes(trimmed)) {
        queries.push(trimmed)
      }
    }

    const found: Partial<Record<VideoAudioTrack, string>> = { ...cached }
    for (const query of queries) {
      const html = await this.fetchText(
        `${this.origin}/search?keyword=${encodeURIComponent(query)}`
      )
      if (html === null) continue
      const entries = extractSearchEntries(html)
      for (const audio of wanted) {
        if (found[audio] !== undefined) continue
        const slug = pickSeries(
          entries.filter((entry) => entry.audio === audio),
          { title: lookup.title, synonyms: lookup.synonyms, year: lookup.year }
        )
        if (slug !== null) found[audio] = slug
      }
      if (wanted.every((audio) => found[audio] !== undefined)) break
    }
    if (found.dub !== undefined || found.sub !== undefined) {
      this.slugCache.set(cacheKey, found)
    }
    return found
  }

  private async resolveTrack(
    audio: VideoAudioTrack,
    slug: string,
    episodeNumber: number
  ): Promise<NormalizedVideoSource | null> {
    const html = await this.fetchText(
      `${this.origin}/play/${encodeURIComponent(slug)}`
    )
    if (html === null) return null
    const epId = extractEpisodeId(html, episodeNumber)
    if (!epId) return null

    const infoText = await this.fetchText(
      `${this.origin}/api/episode/info?id=${encodeURIComponent(epId)}`
    )
    if (infoText === null) return null
    let info: EpisodeInfoResponse
    try {
      info = JSON.parse(infoText) as EpisodeInfoResponse
    } catch {
      return null
    }
    const grabber =
      typeof info.grabber === 'string' ? info.grabber.trim() : ''
    if (!/^https?:\/\//i.test(grabber)) return null

    return {
      provider: this.id,
      serverName: audio === 'dub' ? 'AnimeWorld (ITA)' : 'AnimeWorld (SUB ITA)',
      audio,
      format: /\.m3u8(?:[?#]|$)/i.test(grabber) ? 'hls' : 'mp4',
      quality: null,
      src: grabber,
      headers: { Referer: `${this.origin}/` },
      priority: ANIMEWORLD_PRIORITY,
      audioLanguage: audio === 'dub' ? 'it' : 'ja',
      hardsubLanguage: audio === 'dub' ? null : 'it',
    }
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const wanted: VideoAudioTrack[] = (
        lookup.preferredAudio ?? ['dub', 'sub']
      ).filter((a): a is VideoAudioTrack => a === 'dub' || a === 'sub')
      if (wanted.length === 0) return EMPTY_RESULT

      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const slugs = await this.resolveSlugs(lookup, title, wanted)
      const tasks: Promise<NormalizedVideoSource | null>[] = []
      for (const audio of wanted) {
        const slug = slugs[audio]
        if (slug) tasks.push(this.resolveTrack(audio, slug, lookup.episodeNumber))
      }
      const sources = (await Promise.all(tasks)).filter(
        (s): s is NormalizedVideoSource => s !== null
      )
      return sources.length === 0 ? EMPTY_RESULT : { sources, subtitles: [] }
    } catch {
      return EMPTY_RESULT
    }
  }
}
