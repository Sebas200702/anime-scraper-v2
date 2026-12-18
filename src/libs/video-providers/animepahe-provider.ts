import { createRoutedFetch } from './provider-routes.js'
import {
  type SlugCandidate,
  decodeHtmlEntities,
  pickSeries,
} from './spanish-slug-match.js'
import type {
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_ANIMEPAHE_ORIGIN = 'https://animepahe.ru'
const DEFAULT_TIMEOUT_MS = 8_000
export const ANIMEPAHE_PRIORITY = 16
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const DDOS_GUARD_COOKIE = '__ddg1_=;__ddg2_='

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface AnimePaheProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface SearchApiItem {
  readonly session?: unknown
  readonly title?: unknown
  readonly year?: unknown
}

interface SearchApiResponse {
  readonly data?: unknown
}

interface ReleaseApiItem {
  readonly episode?: unknown
  readonly session?: unknown
}

interface ReleaseApiResponse {
  readonly per_page?: unknown
  readonly last_page?: unknown
  readonly data?: unknown
}

interface KwikCandidate {
  readonly src: string
  readonly audio: VideoAudioTrack
  readonly resolution: number | null
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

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

const parseHttpUrl = (value: string): URL | null => {
  try {
    const parsed = new URL(value.trim())
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed
      : null
  } catch {
    return null
  }
}

const unescapeJsString = (value: string): string =>
  value.replace(/\\([\\'"nrt])/g, (_, ch: string) => {
    if (ch === 'n') return '\n'
    if (ch === 'r') return '\r'
    if (ch === 't') return '\t'
    return ch
  })

const encodePackerToken = (value: number, radix: number): string => {
  const prefix =
    value < radix ? '' : encodePackerToken(Math.floor(value / radix), radix)
  const remainder = value % radix
  const digit =
    remainder > 35
      ? String.fromCharCode(remainder + 29)
      : remainder.toString(36)
  return `${prefix}${digit}`
}

const unpackPacker = (
  payload: string,
  radix: number,
  count: number,
  symbols: readonly string[]
): string | null => {
  if (!Number.isInteger(radix) || radix < 2 || radix > 62) return null
  if (!Number.isInteger(count) || count < 0) return null

  const dict = new Map<string, string>()
  for (let i = count - 1; i >= 0; i -= 1) {
    const replacement = symbols[i]
    if (replacement) {
      dict.set(encodePackerToken(i, radix), replacement)
    }
  }
  return payload.replace(/\b\w+\b/g, (token) => dict.get(token) ?? token)
}

const extractM3u8FromText = (text: string): string | null => {
  const sourceMatch =
    /(?:const|let|var)\s+source\s*=\s*['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i.exec(
      text
    )
  if (sourceMatch?.[1] && isHttpUrl(sourceMatch[1])) {
    return sourceMatch[1].trim()
  }

  const directMatch = /https?:\/\/[^\s'"<>\\]+\.m3u8[^\s'"<>\\]*/i.exec(text)
  if (directMatch?.[0] && isHttpUrl(directMatch[0])) {
    return directMatch[0].trim()
  }

  return null
}

/**
 * Extracts the playable HLS `.m3u8` URL from a Kwik embed HTML page.
 *
 * Supports Dean Edwards P.A.C.K.E.R. obfuscated scripts as well as direct
 * `.m3u8` URLs in the HTML. Never throws.
 */
export const extractKwikStreamUrl = (html: string): string | null => {
  const packerRegex =
    /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\((['"])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])((?:\\.|(?!\5)[^\\])*)\5\.split\(['"]\|['"]\)/g

  for (const match of html.matchAll(packerRegex)) {
    const rawPayload = match[2]
    const radix = Number(match[3])
    const count = Number(match[4])
    const rawSymbols = match[6]
    if (rawPayload === undefined || rawSymbols === undefined) continue

    const payload = unescapeJsString(rawPayload)
    const symbols = unescapeJsString(rawSymbols).split('|')
    const unpacked = unpackPacker(payload, radix, count, symbols)
    if (unpacked === null) continue

    const streamUrl = extractM3u8FromText(unpacked)
    if (streamUrl !== null) return streamUrl
  }

  return extractM3u8FromText(html)
}

const readAttribute = (attrs: string, name: string): string | null => {
  const regex = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  const match = regex.exec(attrs)
  const value = match?.[1] ?? match?.[2]
  return value !== undefined ? decodeHtmlEntities(value).trim() : null
}

const parseResolution = (raw: string | null): number | null => {
  if (!raw) return null
  const match = /(\d+)/.exec(raw)
  if (!match?.[1]) return null
  const parsed = Number.parseInt(match[1], 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

const extractKwikCandidates = (html: string): KwikCandidate[] => {
  const candidates: KwikCandidate[] = []
  const seen = new Set<string>()

  for (const match of html.matchAll(/<(?:button|a)\b([^>]*)>/gi)) {
    const attrs = match[1] ?? ''
    const rawSrc = readAttribute(attrs, 'data-src')
    if (!rawSrc) continue

    const parsedUrl = parseHttpUrl(rawSrc)
    if (!parsedUrl || !parsedUrl.hostname.toLowerCase().includes('kwik')) {
      continue
    }
    const src = parsedUrl.href
    if (seen.has(src)) continue
    seen.add(src)

    const rawAudio = readAttribute(attrs, 'data-audio')?.toLowerCase()
    const audio: VideoAudioTrack = rawAudio === 'eng' ? 'dub' : 'sub'
    const resolution = parseResolution(readAttribute(attrs, 'data-resolution'))

    candidates.push({ src, audio, resolution })
  }

  return candidates
}

const extractSearchCandidates = (payload: unknown): SlugCandidate[] => {
  if (typeof payload !== 'object' || payload === null) return []
  const data = (payload as SearchApiResponse).data
  if (!Array.isArray(data)) return []

  const candidates: SlugCandidate[] = []
  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null) continue
    const item = entry as SearchApiItem
    const session = typeof item.session === 'string' ? item.session.trim() : ''
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    if (!session || !title) continue
    const year =
      typeof item.year === 'number' && Number.isFinite(item.year)
        ? item.year
        : undefined
    candidates.push({ slug: session, title, year })
  }
  return candidates
}

const findEpisodeSession = (
  payload: unknown,
  episodeNumber: number
): string | null => {
  if (typeof payload !== 'object' || payload === null) return null
  const data = (payload as ReleaseApiResponse).data
  if (!Array.isArray(data)) return null

  for (const entry of data) {
    if (typeof entry !== 'object' || entry === null) continue
    const item = entry as ReleaseApiItem
    const epNum = Number(item.episode)
    const session = typeof item.session === 'string' ? item.session.trim() : ''
    if (epNum === episodeNumber && session !== '') {
      return session
    }
  }
  return null
}

const toPositiveInt = (value: unknown): number => {
  const num = Number(value)
  return Number.isInteger(num) && num > 0 ? num : 0
}

export class AnimePaheProvider implements VideoSourceProvider {
  readonly id = 'animepahe' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly sessionCache = new Map<string, string>()

  constructor(options: AnimePaheProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIMEPAHE_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('animepahe')
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private siteHeaders(): Record<string, string> {
    return {
      'User-Agent': BROWSER_USER_AGENT,
      Referer: `${this.origin}/`,
      Cookie: DDOS_GUARD_COOKIE,
    }
  }

  private async fetchJson(url: string): Promise<unknown | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: this.siteHeaders(),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.json()
    } catch {
      return null
    }
  }

  private async fetchSiteText(url: string): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: this.siteHeaders(),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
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

  private async resolveAnimeSession(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey =
      lookup.anilistId != null && lookup.anilistId > 0
        ? `anilist:${lookup.anilistId}`
        : lookup.malId != null && lookup.malId > 0
          ? `mal:${lookup.malId}`
          : `title:${title.toLowerCase()}`
    const cached = this.sessionCache.get(cacheKey)
    if (cached !== undefined) return cached

    const queries = [title]
    for (const synonym of lookup.synonyms ?? []) {
      if (queries.length > MAX_FALLBACK_SYNONYM_QUERIES) break
      const trimmed = synonym.trim()
      if (trimmed && hasLatinCharacters(trimmed) && !queries.includes(trimmed))
        queries.push(trimmed)
    }

    for (const query of queries) {
      const url = `${this.origin}/api?m=search&q=${encodeURIComponent(query)}`
      const payload = await this.fetchJson(url)
      if (payload === null) continue
      const session = pickSeries(extractSearchCandidates(payload), {
        title: lookup.title,
        synonyms: lookup.synonyms,
      })
      if (session !== null) {
        this.sessionCache.set(cacheKey, session)
        return session
      }
    }
    return null
  }

  private async resolveEpisodeSession(
    animeSession: string,
    episodeNumber: number
  ): Promise<string | null> {
    const releaseUrl = (page: number): string =>
      `${this.origin}/api?m=release&id=${encodeURIComponent(animeSession)}&sort=episode_asc&page=${page}`

    const firstPage = await this.fetchJson(releaseUrl(1))
    if (firstPage === null) return null

    const firstHit = findEpisodeSession(firstPage, episodeNumber)
    if (firstHit !== null) return firstHit

    if (typeof firstPage !== 'object' || firstPage === null) return null
    const meta = firstPage as ReleaseApiResponse
    const perPage = toPositiveInt(meta.per_page)
    if (perPage <= 0) return null

    const lastPage = toPositiveInt(meta.last_page)
    let targetPage = Math.ceil(episodeNumber / perPage)
    if (lastPage > 0) {
      targetPage = Math.min(targetPage, lastPage)
    }
    if (targetPage <= 1) return null

    const pagePayload = await this.fetchJson(releaseUrl(targetPage))
    if (pagePayload === null) return null
    return findEpisodeSession(pagePayload, episodeNumber)
  }

  private async resolveTrackSource(
    audio: VideoAudioTrack,
    candidates: readonly KwikCandidate[]
  ): Promise<NormalizedVideoSource | null> {
    const ordered = candidates
      .filter((candidate) => candidate.audio === audio)
      .sort((a, b) => (b.resolution ?? -1) - (a.resolution ?? -1))

    for (const candidate of ordered) {
      const embedHtml = await this.fetchEmbedText(candidate.src)
      if (embedHtml === null) continue
      const streamUrl = extractKwikStreamUrl(embedHtml)
      if (streamUrl === null) continue

      const kwikOrigin = parseHttpUrl(candidate.src)?.origin
      return {
        provider: 'animepahe',
        serverName: `AnimePahe Kwik (${audio === 'sub' ? 'SUB' : 'DUB'})`,
        audio,
        format: 'hls',
        quality:
          candidate.resolution !== null ? `${candidate.resolution}p` : null,
        src: streamUrl,
        headers: kwikOrigin ? { Referer: `${kwikOrigin}/` } : null,
        priority: ANIMEPAHE_PRIORITY,
        audioLanguage: audio === 'sub' ? 'ja' : 'en',
        hardsubLanguage: null,
      }
    }

    return null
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

      const animeSession = await this.resolveAnimeSession(lookup, title)
      if (animeSession === null) return EMPTY_RESULT

      const epSession = await this.resolveEpisodeSession(
        animeSession,
        lookup.episodeNumber
      )
      if (epSession === null) return EMPTY_RESULT

      const playUrl = `${this.origin}/play/${encodeURIComponent(animeSession)}/${encodeURIComponent(epSession)}`
      const playHtml = await this.fetchSiteText(playUrl)
      if (playHtml === null) return EMPTY_RESULT

      const candidates = extractKwikCandidates(playHtml)
      if (candidates.length === 0) return EMPTY_RESULT

      const sources: NormalizedVideoSource[] = []
      for (const audio of requestedAudio) {
        const source = await this.resolveTrackSource(audio, candidates)
        if (source !== null) sources.push(source)
      }

      return sources.length > 0 ? { sources, subtitles: [] } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
