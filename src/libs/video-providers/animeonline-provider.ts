import { orderEmbeds, resolveEmbed } from './embed-resolvers.js'
import { createRoutedFetch } from './provider-routes.js'
import {
  type SpanishDubLanguage,
  spanishSourceLanguages,
} from './source-languages.js'
import {
  type SlugCandidate,
  decodeHtmlEntities,
  normalizeTitle,
  pickSeries,
} from './spanish-slug-match.js'
import {
  type NormalizedVideoSource,
  type VideoAudioTrack,
  type VideoProviderLookup,
  type VideoProviderResult,
  type VideoSourceProvider,
} from './types.js'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

const DEFAULT_ORIGIN = 'https://ww3.animeonline.ninja'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_FALLBACK_SYNONYM_QUERIES = 2

export const ANIMEONLINE_PRIORITY = 32
export const ANIMEONLINE_ES_PRIORITY = 33

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface AnimeOnlineProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

type DooplayTrackKey = 'sub' | 'lat' | 'cast'

interface LanguageTrack {
  readonly key: DooplayTrackKey
  readonly audio: VideoAudioTrack
  readonly dubLanguage?: SpanishDubLanguage
  readonly serverName: string
}

interface AnimeOnlineConfig {
  readonly id: string
  readonly priority: number
  readonly tracks: readonly LanguageTrack[]
}

export interface DooplayPlayerOption {
  readonly type: string
  readonly post: string
  readonly nume: string
  readonly track: DooplayTrackKey
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const foldText = (value: string): string =>
  decodeHtmlEntities(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

const normalizeUrl = (raw: string): string | null => {
  const trimmed = decodeHtmlEntities(raw).trim()
  if (!trimmed) return null
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed
  if (!/^https?:\/\//i.test(candidate) || !URL.canParse(candidate)) return null
  return candidate
}

const extractAttr = (attrs: string, name: string): string | null => {
  const match = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(
    attrs
  )
  return match?.[1]?.trim() || null
}

const classifyTrack = (label: string): DooplayTrackKey => {
  const folded = foldText(label)
  if (/\b(castellano|espana|cast)\b/.test(folded)) return 'cast'
  if (/\b(audio\s+latino|latino|lat)\b/.test(folded)) return 'lat'
  return 'sub'
}

const extractSearchBlockCandidate = (block: string): SlugCandidate | null => {
  const slug = /href=["'][^"']*\/online\/([^"'/?#]+)/i.exec(block)?.[1]?.trim()
  if (!slug) return null

  const rawTitle =
    /<[^>]*class=["'][^"']*\btitle\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(
      block
    )?.[1] ??
    /<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/i.exec(block)?.[1] ??
    /<a\b[^>]*href=["'][^"']*\/online\/[^"']+["'][^>]*>([\s\S]*?)<\/a>/i.exec(
      block
    )?.[1]
  if (!rawTitle) return null

  const title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
  if (!title) return null

  const yearRaw =
    /<span\b[^>]*class=["'][^"']*\byear\b[^"']*["'][^>]*>\s*(\d{4})\s*<\/span>/i.exec(
      block
    )?.[1]
  const year = yearRaw ? Number(yearRaw) : null

  return {
    slug,
    title,
    year: year !== null && Number.isFinite(year) && year > 0 ? year : null,
  }
}

/** Extracts series candidates from Dooplay search result markup. */
export const parseSearchCandidates = (html: string): SlugCandidate[] => {
  const blocks: string[] = []
  for (const match of html.matchAll(
    /<article\b[^>]*>([\s\S]*?)<\/article>/gi
  )) {
    if (match[1]) blocks.push(match[1])
  }
  if (blocks.length === 0) {
    const parts = html.split(
      /(?=<div\b[^>]*class=["'][^"']*\bresult-item\b[^"']*["'][^>]*>)/i
    )
    for (let i = 1; i < parts.length; i += 1) {
      const part = parts[i]
      if (part) blocks.push(part)
    }
  }

  const seen = new Set<string>()
  const candidates: SlugCandidate[] = []
  for (const block of blocks) {
    const candidate = extractSearchBlockCandidate(block)
    if (!candidate || seen.has(candidate.slug)) continue
    seen.add(candidate.slug)
    candidates.push(candidate)
  }
  return candidates
}

/** Parses Dooplay player option elements and classifies their language track. */
export const parseDooplayOptions = (html: string): DooplayPlayerOption[] => {
  const options: DooplayPlayerOption[] = []
  const seen = new Set<string>()
  const openTagRegex = /<([a-z][a-z0-9]*)\b([^>]*)>/gi

  for (const match of html.matchAll(openTagRegex)) {
    const tagName = match[1]
    const attrs = match[2] ?? ''
    if (!tagName) continue

    const type = extractAttr(attrs, 'data-type')
    const post = extractAttr(attrs, 'data-post')
    const nume = extractAttr(attrs, 'data-nume')
    if (!type || !post || !nume) continue
    if (nume.toLowerCase() === 'trailer') continue

    const key = `${type}:${post}:${nume}`
    if (seen.has(key)) continue
    seen.add(key)

    const startIndex = (match.index ?? 0) + match[0].length
    const closeTag = new RegExp(`</${tagName}>`, 'i').exec(
      html.slice(startIndex)
    )
    const innerHtml = closeTag
      ? html.slice(startIndex, startIndex + closeTag.index)
      : ''
    const innerText = innerHtml.replace(/<[^>]+>/g, ' ')
    const titleAttr =
      extractAttr(attrs, 'title') ?? extractAttr(attrs, 'data-title') ?? ''
    const track = classifyTrack(`${titleAttr} ${innerText}`)

    options.push({ type, post, nume, track })
  }

  return options
}

const extractIframeUrl = (html: string): string | null => {
  const src = /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(html)?.[1]
  return src ? normalizeUrl(src) : null
}

const extractDirectIframes = (html: string): string[] => {
  const urls: string[] = []
  const seen = new Set<string>()
  for (const match of html.matchAll(
    /<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi
  )) {
    const url = match[1] ? normalizeUrl(match[1]) : null
    if (!url || seen.has(url)) continue
    seen.add(url)
    urls.push(url)
  }
  return urls
}

const parseAjaxEmbedUrl = (body: string): string | null => {
  try {
    const parsed = JSON.parse(body) as { embed_url?: unknown }
    if (typeof parsed?.embed_url === 'string') {
      return (
        normalizeUrl(parsed.embed_url) ?? extractIframeUrl(parsed.embed_url)
      )
    }
  } catch {
    // Non-JSON response: fall through to HTML iframe extraction
  }
  return extractIframeUrl(body)
}

const cacheKeyFor = (lookup: VideoProviderLookup): string | undefined => {
  if (lookup.anilistId != null && lookup.anilistId > 0) {
    return `anilist:${lookup.anilistId}`
  }
  if (lookup.malId != null && lookup.malId > 0) return `mal:${lookup.malId}`
  return undefined
}

abstract class AnimeOnlineBase implements VideoSourceProvider {
  abstract readonly id: string

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  protected constructor(
    private readonly config: AnimeOnlineConfig,
    options: AnimeOnlineProviderOptions = {}
  ) {
    this.origin = (options.origin ?? DEFAULT_ORIGIN).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch(config.id)
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(url: string): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  private async fetchDooplayEmbed(
    option: DooplayPlayerOption,
    episodeUrl: string
  ): Promise<string | null> {
    try {
      const body = new URLSearchParams({
        action: 'doo_player_ajax',
        post: option.post,
        nume: option.nume,
        type: option.type,
      }).toString()
      const response = await this.fetchImpl(
        `${this.origin}/wp-admin/admin-ajax.php`,
        {
          method: 'POST',
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: episodeUrl,
          },
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      )
      if (!response.ok) return null
      return parseAjaxEmbedUrl(await response.text())
    } catch {
      return null
    }
  }

  private async search(query: string): Promise<SlugCandidate[]> {
    const html = await this.fetchText(
      `${this.origin}/?s=${encodeURIComponent(query)}`
    )
    return html === null ? [] : parseSearchCandidates(html)
  }

  private async resolveSlug(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey = cacheKeyFor(lookup) ?? normalizeTitle(title)
    if (!cacheKey) return null
    const cached = this.slugCache.get(cacheKey)
    if (cached !== undefined) return cached

    const queries = [title]
    const seen = new Set([normalizeTitle(title)])
    let fallbacks = 0
    for (const synonym of lookup.synonyms ?? []) {
      if (fallbacks >= MAX_FALLBACK_SYNONYM_QUERIES) break
      const trimmed = synonym.trim()
      const normalized = normalizeTitle(trimmed)
      if (!trimmed || !hasLatinCharacters(trimmed) || seen.has(normalized)) {
        continue
      }
      seen.add(normalized)
      queries.push(trimmed)
      fallbacks += 1
    }

    for (const query of queries) {
      const slug = pickSeries(await this.search(query), {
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

  private async resolveTrack(
    track: LanguageTrack,
    embeds: readonly string[],
    episodeUrl: string
  ): Promise<NormalizedVideoSource | null> {
    for (const embedUrl of orderEmbeds(embeds)) {
      const resolved = await resolveEmbed(embedUrl, {
        fetchImpl: this.embedFetchImpl,
        timeoutMs: this.timeoutMs,
        referer: episodeUrl,
      })
      if (resolved === null) continue
      return {
        provider: this.config.id,
        serverName: track.serverName,
        audio: track.audio,
        format: resolved.format,
        quality: null,
        src: resolved.src,
        headers: resolved.headers,
        priority: this.config.priority,
        ...spanishSourceLanguages(track.audio, track.dubLanguage ?? 'es-419'),
      }
    }
    return null
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const wanted = this.config.tracks.filter(
        (track) =>
          lookup.preferredAudio === undefined ||
          lookup.preferredAudio.includes(track.audio)
      )
      if (wanted.length === 0) return EMPTY_RESULT

      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const slug = await this.resolveSlug(lookup, title)
      if (slug === null) return EMPTY_RESULT

      const episodeUrl = `${this.origin}/episodio/${slug}-cap-${lookup.episodeNumber}/`
      const html = await this.fetchText(episodeUrl)
      if (html === null) return EMPTY_RESULT

      const options = parseDooplayOptions(html)
      const sources: NormalizedVideoSource[] = []

      if (options.length > 0) {
        for (const track of wanted) {
          const matching = options.filter(
            (option) => option.track === track.key
          )
          if (matching.length === 0) continue

          const embeds: string[] = []
          for (const option of matching) {
            const embedUrl = await this.fetchDooplayEmbed(option, episodeUrl)
            if (embedUrl && !embeds.includes(embedUrl)) embeds.push(embedUrl)
          }
          if (embeds.length === 0) continue

          const source = await this.resolveTrack(track, embeds, episodeUrl)
          if (source !== null) sources.push(source)
        }
      } else {
        const directIframes = extractDirectIframes(html)
        const subTrack = wanted.find((track) => track.key === 'sub')
        if (subTrack && directIframes.length > 0) {
          const source = await this.resolveTrack(
            subTrack,
            directIframes,
            episodeUrl
          )
          if (source !== null) sources.push(source)
        }
      }

      return sources.length > 0 ? { sources, subtitles: [] } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}

/** AnimeOnline: Japanese audio with Spanish subs (`sub`) plus Latin American dub (`dub`). */
export class AnimeOnlineProvider extends AnimeOnlineBase {
  readonly id = 'animeonline' as const

  constructor(options: AnimeOnlineProviderOptions = {}) {
    super(
      {
        id: 'animeonline',
        priority: ANIMEONLINE_PRIORITY,
        tracks: [
          { key: 'sub', audio: 'sub', serverName: 'AnimeOnline (SUB ES)' },
          {
            key: 'lat',
            audio: 'dub',
            dubLanguage: 'es-419',
            serverName: 'AnimeOnline (LAT)',
          },
        ],
      },
      options
    )
  }
}

/** AnimeOnline Castilian dub persisted under its own provider id. */
export class AnimeOnlineEsProvider extends AnimeOnlineBase {
  readonly id = 'animeonline-es' as const

  constructor(options: AnimeOnlineProviderOptions = {}) {
    super(
      {
        id: 'animeonline-es',
        priority: ANIMEONLINE_ES_PRIORITY,
        tracks: [
          {
            key: 'cast',
            audio: 'dub',
            dubLanguage: 'es',
            serverName: 'AnimeOnline (CAST)',
          },
        ],
      },
      options
    )
  }
}
