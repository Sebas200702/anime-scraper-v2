/**
 * Henaojara (Spanish anime site) providers.
 *
 * @remarks
 * Ported from the Pigamer37 animeflv-stremio-addon (`routes/henaojara.js`).
 * The site lists dubbed versions as separate entries whose slug ends in
 * `-latino` or `-castellano`. Two providers share one implementation:
 * `henaojara` (subtitled + Latin American dub) and `henaojara-es`
 * (Castilian dub). Every failure degrades to an empty result; nothing throws.
 */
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
import type {
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_HENAOJARA_ORIGIN = 'https://ww1.henaojara.net'
const DEFAULT_TIMEOUT_MS = 8_000
export const HENAOJARA_PRIORITY = 26
export const HENAOJARA_ES_PRIORITY = 27
const MAX_FALLBACK_SYNONYM_QUERIES = 2
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

type Variant = 'sub' | 'latino' | 'castellano'

interface VariantSpec {
  readonly dubLanguage?: SpanishDubLanguage
  readonly audio: VideoAudioTrack
  readonly serverName: string
}

const VARIANTS: Readonly<Record<Variant, VariantSpec>> = {
  sub: { audio: 'sub', serverName: 'Henaojara (SUB ES)' },
  latino: {
    audio: 'dub',
    dubLanguage: 'es-419',
    serverName: 'Henaojara (LAT)',
  },
  castellano: {
    audio: 'dub',
    dubLanguage: 'es',
    serverName: 'Henaojara (CAST)',
  },
}

export interface HenaojaraProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface HenaojaraProviderConfig {
  readonly id: string
  readonly priority: number
  readonly variants: readonly Variant[]
}

interface VariantCandidate extends SlugCandidate {
  readonly variant: Variant
}

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const variantOfSlug = (slug: string): Variant =>
  /-latino$/i.test(slug)
    ? 'latino'
    : /-castellano$/i.test(slug)
      ? 'castellano'
      : 'sub'

const stripLanguageTag = (title: string): string =>
  title
    .replace(
      /\s*[([]?\s*(?:audio\s+|espa[ñn]ol\s+)?(?:latino|castellano)\s*[)\]]?\s*$/i,
      ''
    )
    .trim()

const extractSearchCandidates = (html: string): VariantCandidate[] => {
  const candidates: VariantCandidate[] = []
  const articles = html.match(/<article\b[\s\S]*?<\/article>/gi) ?? []
  for (const article of articles) {
    const href = /<a\b[^>]*\bhref=["']\.?\/?anime\/([^"'/?#]+)\/?["']/i.exec(
      article
    )?.[1]
    if (!href) continue
    const rawTitle =
      /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(article)?.[1] ??
      /<img\b[^>]*\balt=["']([^"']*)["']/i.exec(article)?.[1] ??
      ''
    const title = stripLanguageTag(decodeHtmlEntities(rawTitle.trim()))
    if (!title) continue
    candidates.push({ slug: href, title, variant: variantOfSlug(href) })
  }
  return candidates
}

const decodeHex = (hex: string): string => {
  let out = ''
  for (let index = 0; index + 1 < hex.length; index += 2) {
    out += String.fromCharCode(Number.parseInt(hex.slice(index, index + 2), 16))
  }
  return out
}

const extractEmbedUrls = (html: string): string[] => {
  const urls: string[] = []
  for (const match of html.matchAll(
    /<li\b[^>]*\bencrypt=["']([0-9a-fA-F]+)["']/gi
  )) {
    const decoded = decodeHex(match[1] ?? '')
    if (URL.canParse(decoded)) urls.push(decoded)
  }
  return urls
}

class HenaojaraProvider implements VideoSourceProvider {
  readonly id: string

  private readonly config: HenaojaraProviderConfig
  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(
    config: HenaojaraProviderConfig,
    options: HenaojaraProviderOptions = {}
  ) {
    this.config = config
    this.id = config.id
    this.origin = (options.origin ?? DEFAULT_HENAOJARA_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createRoutedFetch(config.id)
    this.embedFetchImpl =
      options.embedFetchImpl ?? options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async fetchText(
    url: string,
    init: {
      method?: string
      body?: string
      headers?: Record<string, string>
    } = {}
  ): Promise<string | null> {
    try {
      const response = await this.fetchImpl(url, {
        method: init.method ?? 'GET',
        ...(init.body !== undefined ? { body: init.body } : {}),
        headers: { 'User-Agent': BROWSER_USER_AGENT, ...init.headers },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return null
      return await response.text()
    } catch {
      return null
    }
  }

  /** Slugs per wanted variant, searching the title then Latin synonyms. */
  private async resolveSlugs(
    lookup: VideoProviderLookup,
    variants: readonly Variant[],
    cacheBase: string
  ): Promise<Map<Variant, string>> {
    const found = new Map<Variant, string>()
    const pending = new Set<Variant>()
    for (const variant of variants) {
      const cached = this.slugCache.get(`${cacheBase}|${variant}`)
      if (cached !== undefined) found.set(variant, cached)
      else pending.add(variant)
    }
    if (pending.size === 0) return found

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
      const trimmed = synonym.trim()
      if (!trimmed || !hasLatinCharacters(trimmed)) continue
      const before = queries.length
      addQuery(trimmed)
      if (queries.length > before) fallbacks += 1
    }

    for (const query of queries) {
      if (pending.size === 0) break
      const searchUrl = `${this.origin}/animes?buscar=${encodeURIComponent(query)}`
      const html = await this.fetchText(searchUrl)
      if (html === null) continue
      const candidates = extractSearchCandidates(html)
      for (const variant of [...pending]) {
        const slug = pickSeries(
          candidates.filter((candidate) => candidate.variant === variant),
          { title: lookup.title, synonyms: lookup.synonyms }
        )
        if (slug === null) continue
        this.slugCache.set(`${cacheBase}|${variant}`, slug)
        found.set(variant, slug)
        pending.delete(variant)
      }
    }
    return found
  }

  private async resolveVariant(
    variant: Variant,
    slug: string,
    episodeNumber: number
  ): Promise<NormalizedVideoSource | null> {
    const episodeUrl = `${this.origin}/ver/${slug}-${episodeNumber}`
    const episodeHtml = await this.fetchText(episodeUrl)
    if (episodeHtml === null) return null
    const encrypted = /\bdata-encrypt=["']([^"']+)["']/i.exec(episodeHtml)?.[1]
    if (!encrypted) return null

    const listHtml = await this.fetchText(`${this.origin}/hj`, {
      method: 'POST',
      body: `acc=opt&i=${encodeURIComponent(encrypted)}`,
      headers: {
        Accept: '*/*',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: episodeUrl,
      },
    })
    if (listHtml === null) return null

    for (const embedUrl of orderEmbeds(extractEmbedUrls(listHtml))) {
      const resolved = await resolveEmbed(embedUrl, {
        fetchImpl: this.embedFetchImpl,
        timeoutMs: this.timeoutMs,
        referer: episodeUrl,
      })
      if (resolved === null) continue
      const spec = VARIANTS[variant]
      return {
        provider: this.id,
        serverName: spec.serverName,
        audio: spec.audio,
        format: resolved.format,
        quality: null,
        src: resolved.src,
        headers: resolved.headers,
        priority: this.config.priority,
        ...spanishSourceLanguages(spec.audio, spec.dubLanguage ?? 'es-419'),
      }
    }
    return null
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const wanted = this.config.variants.filter(
        (variant) =>
          lookup.preferredAudio === undefined ||
          lookup.preferredAudio.includes(VARIANTS[variant].audio)
      )
      if (wanted.length === 0) return EMPTY_RESULT

      const title =
        lookup.title?.trim() ||
        lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const cacheBase =
        lookup.anilistId != null && lookup.anilistId > 0
          ? `anilist:${lookup.anilistId}`
          : lookup.malId != null && lookup.malId > 0
            ? `mal:${lookup.malId}`
            : normalizeTitle(title)
      if (!cacheBase) return EMPTY_RESULT

      const slugs = await this.resolveSlugs(
        { ...lookup, title },
        wanted,
        cacheBase
      )
      const sources: NormalizedVideoSource[] = []
      for (const variant of wanted) {
        const slug = slugs.get(variant)
        if (slug === undefined) continue
        const source = await this.resolveVariant(
          variant,
          slug,
          lookup.episodeNumber
        )
        if (source !== null) sources.push(source)
      }
      return sources.length > 0 ? { sources, subtitles: [] } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}

/** Subtitled (Spanish subs) and Latin American dub entries. */
export class HenaojaraSubLatProvider extends HenaojaraProvider {
  constructor(options: HenaojaraProviderOptions = {}) {
    super(
      {
        id: 'henaojara',
        priority: HENAOJARA_PRIORITY,
        variants: ['sub', 'latino'],
      },
      options
    )
  }
}

/** Castilian dub entries, persisted under their own provider id. */
export class HenaojaraEsProvider extends HenaojaraProvider {
  constructor(options: HenaojaraProviderOptions = {}) {
    super(
      {
        id: 'henaojara-es',
        priority: HENAOJARA_ES_PRIORITY,
        variants: ['castellano'],
      },
      options
    )
  }
}
