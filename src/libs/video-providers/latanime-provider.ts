import { orderEmbeds, resolveEmbed } from './embed-resolvers.js'
import { createRoutedFetch } from './provider-routes.js'
import {
  type SpanishDubLanguage,
  spanishSourceLanguages,
} from './source-languages.js'
import {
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

const DEFAULT_LATANIME_ORIGIN = 'https://latanime.org'
const DEFAULT_TIMEOUT_MS = 8_000
const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }
export const LATANIME_PRIORITY = 24
export const LATANIME_ES_PRIORITY = 25
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

type SiteLanguage = 'lat' | 'esp' | 'cat' | 'sub'

export interface LatanimeProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface Target {
  readonly dubLanguage?: SpanishDubLanguage
  readonly language: SiteLanguage
  readonly audio: VideoAudioTrack
  readonly serverName: string
}

interface ProviderConfig {
  readonly id: string
  readonly priority: number
  readonly targets: readonly Target[]
}

interface SiteEntry {
  readonly slug: string
  readonly title: string
  readonly language: SiteLanguage
}

const LANGUAGE_BY_TAG: Readonly<Record<string, SiteLanguage>> = {
  latino: 'lat',
  castellano: 'esp',
  catalan: 'cat',
}
const LANGUAGE_TAG =
  /\s+(latino|castellano|catal[aá]n)(?=(\s+(?:s|season\s*|temporada\s*)?\d{1,2})?(\s+(?:\d{3,4}p|cr|hd))*$)/i
const QUALITY_SUFFIX = /\s+(\d{3,4}p|cr|hd)$/i

/** Splits the dub language tag off a site title; no tag means Japanese + subs. */
const parseSiteTitle = (
  raw: string
): { title: string; language: SiteLanguage } => {
  let language: SiteLanguage = 'sub'
  let title = raw.trim()
  let previous: string
  do {
    previous = title
    title = title
      .replace(LANGUAGE_TAG, (_, tag: string) => {
        language =
          LANGUAGE_BY_TAG[
            tag.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
          ] ?? 'cat'
        return ''
      })
      .replace(QUALITY_SUFFIX, '')
  } while (title !== previous)
  return { title, language }
}

const extractEntries = (html: string): SiteEntry[] => {
  const entries: SiteEntry[] = []
  const anchors =
    /<a\b[^>]*href=["']([^"']*\/anime\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
  for (const match of html.matchAll(anchors)) {
    const slug = /\/anime\/([^/?#"']+)/.exec(match[1] ?? '')?.[1]
    const heading = /<h[23][^>]*>([\s\S]*?)<\/h[23]>/i.exec(match[2] ?? '')?.[1]
    if (!slug || !heading) continue
    const raw = decodeHtmlEntities(heading.replace(/<[^>]+>/g, ' ')).trim()
    if (!raw) continue
    const { title, language } = parseSiteTitle(raw)
    entries.push({ slug, title, language })
  }
  return entries
}

const extractEmbedUrls = (html: string): string[] => {
  const urls: string[] = []
  for (const tag of html.matchAll(/<a\b[^>]*>/gi)) {
    if (!/class=["'][^"']*\bplay-video\b/i.test(tag[0])) continue
    const encoded = /data-player=["']([^"']+)["']/i.exec(tag[0])?.[1]
    if (!encoded) continue
    try {
      const decoded = atob(encoded.trim()).trim()
      if (/^https?:\/\//i.test(decoded)) urls.push(decoded)
    } catch {
      // not base64: skip
    }
  }
  return urls
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const stripSeasonSuffix = (title: string): string =>
  title.replace(/\s+(?:s|season\s*|temporada\s*)?\d{1,2}$/i, '')

abstract class LatanimeBase implements VideoSourceProvider {
  abstract readonly id: string

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, Map<SiteLanguage, string>>()

  protected constructor(
    private readonly config: ProviderConfig,
    options: LatanimeProviderOptions
  ) {
    this.origin = (options.origin ?? DEFAULT_LATANIME_ORIGIN).replace(
      /\/+$/,
      ''
    )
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

  private async search(query: string): Promise<SiteEntry[]> {
    const params = new URLSearchParams({ q: query })
    const html = await this.fetchText(`${this.origin}/buscar?${params}`)
    return html === null ? [] : extractEntries(html)
  }

  private async resolveSlugs(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<Map<SiteLanguage, string>> {
    const cacheKey = lookup.anilistId
      ? `anilist:${lookup.anilistId}`
      : lookup.malId
        ? `mal:${lookup.malId}`
        : normalizeTitle(title)
    const cached = this.slugCache.get(cacheKey)
    if (cached) return cached

    const queries: string[] = []
    const seen = new Set<string>()
    const addQuery = (value: string): void => {
      const query = stripSeasonSuffix(value.trim())
      const key = normalizeTitle(query)
      if (!key || seen.has(key)) return
      seen.add(key)
      queries.push(query)
    }
    addQuery(title)
    let fallbacks = 0
    for (const synonym of lookup.synonyms ?? []) {
      if (fallbacks >= MAX_FALLBACK_SYNONYM_QUERIES) break
      if (!hasLatinCharacters(synonym)) continue
      const before = queries.length
      addQuery(synonym)
      if (queries.length > before) fallbacks += 1
    }

    const found = new Map<SiteLanguage, string>()
    const wanted = this.config.targets.map((target) => target.language)
    for (const query of queries) {
      const entries = await this.search(query)
      for (const language of wanted) {
        if (found.has(language)) continue
        const slug = pickSeries(
          entries.filter((entry) => entry.language === language),
          { title: lookup.title, synonyms: lookup.synonyms, year: lookup.year }
        )
        if (slug) found.set(language, slug)
      }
      if (found.size === wanted.length) break
    }
    if (found.size > 0) this.slugCache.set(cacheKey, found)
    return found
  }

  private async resolveTarget(
    target: Target,
    slug: string,
    episodeNumber: number
  ): Promise<NormalizedVideoSource | null> {
    const episodeUrl = `${this.origin}/ver/${slug}-episodio-${episodeNumber}`
    const html = await this.fetchText(episodeUrl)
    if (html === null) return null
    for (const embedUrl of orderEmbeds(extractEmbedUrls(html))) {
      const resolved = await resolveEmbed(embedUrl, {
        fetchImpl: this.embedFetchImpl,
        timeoutMs: this.timeoutMs,
        referer: episodeUrl,
      })
      if (!resolved) continue
      return {
        provider: this.config.id,
        serverName: target.serverName,
        audio: target.audio,
        format: resolved.format,
        quality: null,
        src: resolved.src,
        headers: resolved.headers,
        priority: this.config.priority,
        ...spanishSourceLanguages(target.audio, target.dubLanguage ?? 'es-419'),
      }
    }
    return null
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const targets = this.config.targets.filter(
        (target) =>
          lookup.preferredAudio === undefined ||
          lookup.preferredAudio.includes(target.audio)
      )
      if (targets.length === 0) return EMPTY_RESULT

      const slugs = await this.resolveSlugs(lookup, title)
      const sources: NormalizedVideoSource[] = []
      for (const target of targets) {
        const slug = slugs.get(target.language)
        if (!slug) continue
        const source = await this.resolveTarget(
          target,
          slug,
          lookup.episodeNumber
        )
        if (source) sources.push(source)
      }
      return sources.length > 0 ? { sources, subtitles: [] } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}

/** Latanime: Latin American dub (`dub`) and Japanese + Spanish subs (`sub`). */
export class LatanimeProvider extends LatanimeBase {
  readonly id = 'latanime' as const

  constructor(options: LatanimeProviderOptions = {}) {
    super(
      {
        id: 'latanime',
        priority: LATANIME_PRIORITY,
        targets: [
          {
            language: 'lat',
            audio: 'dub',
            dubLanguage: 'es-419',
            serverName: 'Latanime (LAT)',
          },
          { language: 'sub', audio: 'sub', serverName: 'Latanime (SUB ES)' },
        ],
      },
      options
    )
  }
}

/** Latanime Castilian dub as its own provider id; Catalan is never used. */
export class LatanimeEsProvider extends LatanimeBase {
  readonly id = 'latanime-es' as const

  constructor(options: LatanimeProviderOptions = {}) {
    super(
      {
        id: 'latanime-es',
        priority: LATANIME_ES_PRIORITY,
        targets: [
          {
            language: 'esp',
            audio: 'dub',
            dubLanguage: 'es',
            serverName: 'Latanime (CAST)',
          },
        ],
      },
      options
    )
  }
}
