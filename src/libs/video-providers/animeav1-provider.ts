import { orderEmbeds, resolveEmbed } from './embed-resolvers.js'
import { createRoutedFetch } from './provider-routes.js'
import { spanishSourceLanguages } from './source-languages.js'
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

const DEFAULT_ANIMEAV1_ORIGIN = 'https://animeav1.com'
const DEFAULT_TIMEOUT_MS = 8_000
/** Registered after tatakai (5) and before jkanime (30). */
export const ANIMEAV1_PRIORITY = 20
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

/** Page-script key, source audio and display name per audio track. */
const AUDIO_TRACKS: ReadonlyArray<{
  readonly audio: VideoAudioTrack
  readonly key: 'SUB' | 'DUB'
  readonly serverName: string
}> = [
  { audio: 'sub', key: 'SUB', serverName: 'AnimeAV1 (SUB ES)' },
  { audio: 'dub', key: 'DUB', serverName: 'AnimeAV1 (LAT)' },
]

export interface AnimeAv1ProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const extractSearchCandidates = (html: string): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  for (const article of html.matchAll(/<article\b[\s\S]*?<\/article>/gi)) {
    const slug = /href=["']\/media\/([^/"'?#]+)\/?["']/i.exec(article[0])?.[1]
    const title = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(article[0])?.[1]
    if (!slug || !title) continue
    candidates.push({ slug, title: decodeHtmlEntities(title.trim()) })
  }
  return candidates
}

/** `embeds:{SUB:[..],DUB:[..]}` / `downloads:{..}` block body from the SvelteKit bootstrap script. */
const readServerList = (
  script: string,
  block: 'embeds' | 'downloads',
  key: 'SUB' | 'DUB'
): string[] => {
  const body = new RegExp(
    `${block}:\\s?\\{((?:\\w+:\\s?\\[.*?\\],?)*)\\}`
  ).exec(script)?.[1]
  const list = body
    ? new RegExp(`\\b${key}:\\s?(\\[.*?\\])`).exec(body)?.[1]
    : undefined
  if (!list) return []
  return [...list.matchAll(/\burl:\s?"(.*?)"/g)]
    .map((match) => (match[1] ?? '').replace(/\\\//g, '/'))
    .filter((url) => url !== '')
}

const findBootstrapScript = (html: string): string | null => {
  for (const script of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (script[1]?.includes('kit.start(')) return script[1]
  }
  return null
}

const DIRECT_MEDIA = /\.(m3u8|mp4)(?:[?#]|$)/i

export class AnimeAv1Provider implements VideoSourceProvider {
  readonly id = 'animeav1' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(options: AnimeAv1ProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIMEAV1_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch('animeav1')
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(url: string): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  async resolveSlug(
    lookup: VideoProviderLookup,
    cacheKey: string
  ): Promise<string | null> {
    const cached = this.slugCache.get(cacheKey)
    if (cached !== undefined) return cached

    const title = lookup.title?.trim() ?? ''
    const queries: string[] = []
    const seen = new Set<string>()
    const addQuery = (raw: string): void => {
      const norm = normalizeTitle(raw)
      if (!norm || seen.has(norm)) return
      seen.add(norm)
      queries.push(raw.trim())
    }
    if (title) addQuery(title)
    let fallbacks = 0
    for (const synonym of lookup.synonyms ?? []) {
      if (fallbacks >= MAX_FALLBACK_SYNONYM_QUERIES) break
      if (!hasLatinCharacters(synonym)) continue
      const before = queries.length
      addQuery(synonym)
      if (queries.length > before) fallbacks += 1
    }

    for (const query of queries) {
      const searchUrl = new URL(`${this.origin}/catalogo`)
      searchUrl.searchParams.set('search', query)
      const html = await this.fetchText(searchUrl.href)
      if (html === null) continue
      const slug = pickSeries(extractSearchCandidates(html), {
        title: lookup.title,
        synonyms: lookup.synonyms,
        year: lookup.year,
      })
      if (slug !== null) {
        this.slugCache.set(cacheKey, slug)
        return slug
      }
    }
    return null
  }

  private async resolveAudio(
    script: string,
    key: 'SUB' | 'DUB',
    serverName: string,
    audio: VideoAudioTrack,
    episodeUrl: string
  ): Promise<NormalizedVideoSource | null> {
    const urls = [
      ...readServerList(script, 'embeds', key),
      ...readServerList(script, 'downloads', key),
    ]
    const direct = urls.find((url) => DIRECT_MEDIA.test(url))
    if (direct !== undefined) {
      return {
        provider: this.id,
        serverName,
        audio,
        format: /\.m3u8/i.test(direct) ? 'hls' : 'mp4',
        quality: null,
        src: direct,
        headers: { Referer: `${this.origin}/`, Origin: this.origin },
        priority: ANIMEAV1_PRIORITY,
        ...spanishSourceLanguages(audio, 'es-419'),
      }
    }
    for (const embedUrl of orderEmbeds(urls)) {
      const resolved = await resolveEmbed(embedUrl, {
        fetchImpl: this.embedFetchImpl,
        timeoutMs: this.timeoutMs,
        referer: episodeUrl,
      })
      if (resolved === null) continue
      return {
        provider: this.id,
        serverName,
        audio,
        format: resolved.format,
        quality: null,
        src: resolved.src,
        headers: resolved.headers,
        priority: ANIMEAV1_PRIORITY,
        ...spanishSourceLanguages(audio, 'es-419'),
      }
    }
    return null
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const tracks = AUDIO_TRACKS.filter(
        ({ audio }) =>
          lookup.preferredAudio === undefined ||
          lookup.preferredAudio.includes(audio)
      )
      if (tracks.length === 0) return EMPTY_RESULT

      const hasTitle =
        (lookup.title?.trim() ?? '') !== '' ||
        (lookup.synonyms ?? []).some((s) => s.trim() !== '')
      if (!hasTitle) return EMPTY_RESULT
      const effective: VideoProviderLookup = {
        ...lookup,
        title: lookup.title?.trim() || lookup.synonyms?.[0]?.trim(),
      }

      const cacheKey =
        lookup.anilistId != null && lookup.anilistId > 0
          ? `anilist:${lookup.anilistId}`
          : lookup.malId != null && lookup.malId > 0
            ? `mal:${lookup.malId}`
            : normalizeTitle(effective.title ?? '')
      if (!cacheKey) return EMPTY_RESULT

      const slug = await this.resolveSlug(effective, cacheKey)
      if (slug === null) return EMPTY_RESULT

      const episodeUrl = `${this.origin}/media/${slug}/${lookup.episodeNumber}`
      const html = await this.fetchText(episodeUrl)
      if (html === null) return EMPTY_RESULT
      const script = findBootstrapScript(html)
      if (script === null) return EMPTY_RESULT

      const sources: NormalizedVideoSource[] = []
      for (const { audio, key, serverName } of tracks) {
        const source = await this.resolveAudio(
          script,
          key,
          serverName,
          audio,
          episodeUrl
        )
        if (source !== null) sources.push(source)
      }
      return sources.length === 0 ? EMPTY_RESULT : { sources, subtitles: [] }
    } catch {
      return EMPTY_RESULT
    }
  }
}
