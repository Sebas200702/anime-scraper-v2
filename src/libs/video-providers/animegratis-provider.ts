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

const DEFAULT_ORIGIN = 'https://animegratis.net'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_FALLBACK_SYNONYM_QUERIES = 2

export const ANIMEGRATIS_PRIORITY = 28
export const ANIMEGRATIS_ES_PRIORITY = 29

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export interface AnimeGratisProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface LanguageTrack {
  readonly dubLanguage?: SpanishDubLanguage
  /** Language group key used by the site (`ja`, `lat`, `cast`). */
  readonly group: string
  readonly audio: VideoAudioTrack
  readonly serverName: string
}

interface AnimeGratisConfig {
  readonly id: string
  readonly priority: number
  readonly tracks: readonly LanguageTrack[]
}

interface DirectoryAnime {
  readonly t?: unknown
  readonly sl?: unknown
  readonly yr?: unknown
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const addEmbed = (
  groups: Map<string, string[]>,
  group: string,
  rawUrl: unknown
): void => {
  if (typeof rawUrl !== 'string' || !URL.canParse(rawUrl)) return
  const list = groups.get(group) ?? []
  if (!list.includes(rawUrl)) list.push(rawUrl)
  groups.set(group, list)
}

const parsePlayerData = (html: string): Map<string, string[]> | null => {
  const raw =
    /<script id="player-ui-data" type="application\/json">([\s\S]*?)<\/script>/.exec(
      html
    )?.[1]
  if (!raw) return null
  const groups = new Map<string, string[]>()
  const data = JSON.parse(raw) as { groups?: Record<string, unknown> }
  for (const [group, entries] of Object.entries(data.groups ?? {})) {
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      const players = (entry as { players?: unknown }).players
      if (!Array.isArray(players)) continue
      for (const player of players) {
        addEmbed(groups, group, (player as { url?: unknown }).url)
      }
    }
  }
  return groups
}

const parseServerButtons = (html: string): Map<string, string[]> => {
  const groups = new Map<string, string[]>()
  for (const tag of html.match(/<[a-z]+\b[^>]*\bserver-btn\b[^>]*>/gi) ?? []) {
    const url = /\bdata-url\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    const group = /\bdata-lang-group\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]
    addEmbed(groups, group ?? 'ja', url ? decodeHtmlEntities(url) : url)
  }
  return groups
}

/** Embed URLs per language group, from the JSON blob or the button markup. */
export const parseEpisodeEmbeds = (html: string): Map<string, string[]> => {
  try {
    const fromJson = parsePlayerData(html)
    if (fromJson && fromJson.size > 0) return fromJson
  } catch {
    // fall through to the markup form
  }
  return parseServerButtons(html)
}

const toCandidates = (body: unknown): SlugCandidate[] => {
  const animes = (body as { animes?: unknown })?.animes
  if (!Array.isArray(animes)) return []
  const candidates: SlugCandidate[] = []
  for (const item of animes as DirectoryAnime[]) {
    if (typeof item?.sl !== 'string' || typeof item.t !== 'string') continue
    const year = Number(item.yr)
    candidates.push({
      slug: item.sl,
      title: item.t,
      year: Number.isFinite(year) && year > 0 ? year : null,
    })
  }
  return candidates
}

const cacheKeyFor = (lookup: VideoProviderLookup): string | undefined => {
  if (lookup.anilistId != null && lookup.anilistId > 0) {
    return `anilist:${lookup.anilistId}`
  }
  if (lookup.malId != null && lookup.malId > 0) return `mal:${lookup.malId}`
  return undefined
}

/**
 * Shared AnimeGratis implementation: JSON directory search, episode page with
 * language groups, then the first embed per language that resolves.
 *
 * @remarks
 * Bun's fetch accepts the oversized response headers the site sends (verified
 * with a 100 KB header), so no Node `http` fallback is needed.
 */
class AnimeGratisBase implements VideoSourceProvider {
  readonly id: string

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(
    private readonly config: AnimeGratisConfig,
    options: AnimeGratisProviderOptions = {}
  ) {
    this.id = config.id
    this.origin = (options.origin ?? DEFAULT_ORIGIN).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch(config.id)
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(
    url: string,
    headers: Record<string, string> = {}
  ): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: { 'User-Agent': BROWSER_USER_AGENT, ...headers },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  private async search(query: string): Promise<SlugCandidate[]> {
    const url = `${this.origin}/api/animes/directory?q=${encodeURIComponent(query)}`
    const text = await this.fetchText(url, { Accept: 'application/json' })
    if (text === null) return []
    try {
      return toCandidates(JSON.parse(text))
    } catch {
      return []
    }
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
        lookup.synonyms?.find((s) => s.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const slug = await this.resolveSlug(lookup, title)
      if (slug === null) return EMPTY_RESULT

      const episodeUrl = `${this.origin}/anime/${slug}/episodio-${lookup.episodeNumber}`
      const html = await this.fetchText(episodeUrl)
      if (html === null) return EMPTY_RESULT

      const groups = parseEpisodeEmbeds(html)
      const sources: NormalizedVideoSource[] = []
      for (const track of wanted) {
        const embeds = groups.get(track.group)
        if (!embeds || embeds.length === 0) continue
        const source = await this.resolveTrack(track, embeds, episodeUrl)
        if (source !== null) sources.push(source)
      }
      return sources.length > 0 ? { sources, subtitles: [] } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}

/** Japanese audio with Spanish subs (`sub`) plus the Latin American dub. */
export class AnimeGratisProvider extends AnimeGratisBase {
  constructor(options: AnimeGratisProviderOptions = {}) {
    super(
      {
        id: 'animegratis',
        priority: ANIMEGRATIS_PRIORITY,
        tracks: [
          { group: 'ja', audio: 'sub', serverName: 'AnimeGratis (SUB ES)' },
          {
            group: 'lat',
            audio: 'dub',
            dubLanguage: 'es-419',
            serverName: 'AnimeGratis (LAT)',
          },
        ],
      },
      options
    )
  }
}

/** Castilian dub, persisted under its own provider id. */
export class AnimeGratisEsProvider extends AnimeGratisBase {
  constructor(options: AnimeGratisProviderOptions = {}) {
    super(
      {
        id: 'animegratis-es',
        priority: ANIMEGRATIS_ES_PRIORITY,
        tracks: [
          {
            group: 'cast',
            audio: 'dub',
            dubLanguage: 'es',
            serverName: 'AnimeGratis (CAST)',
          },
        ],
      },
      options
    )
  }
}
