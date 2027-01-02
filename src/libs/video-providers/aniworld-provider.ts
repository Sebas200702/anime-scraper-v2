import { orderEmbeds, resolveEmbed } from './embed-resolvers.js'
import { normalizeTitle, pickSeries } from './spanish-slug-match.js'
import type {
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_ANIWORLD_ORIGIN = 'https://aniworld.to'
const DEFAULT_TIMEOUT_MS = 8_000
export const ANIWORLD_PRIORITY = 37
const MAX_REDIRECT_ATTEMPTS = 8
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface AniWorldProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

const slugifyTitle = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const detectSeason = (title: string): number => {
  const m =
    /\b(?:season|staffel|temporada)\s*(\d+)\b/i.exec(title) ??
    /\b(\d+)(?:st|nd|rd|th)\s+season\b/i.exec(title)
  const n = m?.[1] ? Number(m[1]) : 1
  return Number.isInteger(n) && n >= 1 ? n : 1
}

const extractRedirectPaths = (
  html: string
): Array<{ path: string; isDub: boolean }> => {
  const seen = new Set<string>()
  const out: Array<{ path: string; isDub: boolean }> = []
  for (const match of html.matchAll(
    /data-play-url=["'](\/r\?t=[^"']+)["'][^>]*>([\s\S]{0,240}?)(?:<\/button>|<\/a>)/gi
  )) {
    const path = match[1]
    if (!path || seen.has(path)) continue
    seen.add(path)
    const label = (match[2] ?? '').replace(/<[^>]+>/g, ' ').toLowerCase()
    const isDub = !/untertitel|sub\b|jap/.test(label)
    out.push({ path, isDub })
  }
  if (out.length === 0) {
    for (const m of html.matchAll(/data-play-url=["'](\/r\?t=[^"']+)["']/gi)) {
      const path = m[1]
      if (!path || seen.has(path)) continue
      seen.add(path)
      out.push({ path, isDub: true })
    }
  }
  return out
}

const extractSearchSlugs = (
  html: string
): Array<{ slug: string; title: string }> => {
  const hits: Array<{ slug: string; title: string }> = []
  const seen = new Set<string>()
  for (const m of html.matchAll(
    /href=["']\/anime\/stream\/([a-z0-9-]+)\/?["'][^>]*>([\s\S]{0,160}?)<\/a>/gi
  )) {
    const slug = m[1]?.trim()
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    const text = (m[2] ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    hits.push({ slug, title: text || slug.replace(/-/g, ' ') })
  }
  return hits
}

/**
 * AniWorld (de): German dub (`GerDub`) and German sub (`GerSub`) provider
 * backed by `aniworld.to`. Follows `/r?t=` redirects and ALWAYS unwraps hoster
 * URLs (`vidmoly`, `voe`, `dood`, ...) into direct HLS/MP4 via `resolveEmbed`.
 */
export class AniWorldProvider implements VideoSourceProvider {
  readonly id = 'aniworld' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly slugCache = new Map<string, string>()

  constructor(options: AniWorldProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIWORLD_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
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

  private async resolveSlug(
    lookup: VideoProviderLookup,
    title: string
  ): Promise<string | null> {
    const cacheKey =
      lookup.anilistId != null && lookup.anilistId > 0
        ? `anilist:${lookup.anilistId}`
        : lookup.malId != null && lookup.malId > 0
          ? `mal:${lookup.malId}`
          : `title:${normalizeTitle(title)}`
    const cached = this.slugCache.get(cacheKey)
    if (cached !== undefined) return cached

    // Fast path: try deterministic slug of synonym/title directly (1 request).
    const candidates = [title, ...(lookup.synonyms ?? [])]
      .map((t) => slugifyTitle(t.replace(/\s*(?:\d+(?:st|nd|rd|th)\s+season|season\s+\d+)\s*$/i, '')))
      .filter((s, i, a) => s.length >= 2 && a.indexOf(s) === i)
      .slice(0, 2)

    for (const slug of candidates) {
      const probe = await this.fetchText(`${this.origin}/anime/stream/${slug}/`)
      if (probe && probe.includes('/staffel-')) {
        this.slugCache.set(cacheKey, slug)
        return slug
      }
    }

    const searchHtml = await this.fetchText(
      `${this.origin}/search?q=${encodeURIComponent(title)}`
    )
    if (!searchHtml) return null
    const slug = pickSeries(extractSearchSlugs(searchHtml), {
      title: lookup.title,
      synonyms: lookup.synonyms,
      year: lookup.year,
    })
    if (slug) this.slugCache.set(cacheKey, slug)
    return slug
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
        lookup.synonyms?.find((v) => v.trim() !== '')?.trim()
      if (!title) return EMPTY_RESULT

      const slug = await this.resolveSlug(lookup, title)
      if (!slug) return EMPTY_RESULT

      const season = detectSeason(title)
      const episodeUrl = `${this.origin}/anime/stream/${slug}/staffel-${season}/episode-${lookup.episodeNumber}`
      const epRes = await this.fetchImpl(episodeUrl, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!epRes.ok) return EMPTY_RESULT
      const cookies =
        typeof epRes.headers.getSetCookie === 'function'
          ? epRes.headers
              .getSetCookie()
              .map((c) => c.split(';')[0])
              .join('; ')
          : ''
      const html = await epRes.text()

      const audio: VideoAudioTrack = wanted.includes('dub') ? 'dub' : 'sub'
      const redirects = extractRedirectPaths(html).slice(
        0,
        MAX_REDIRECT_ATTEMPTS
      )
      for (const entry of redirects) {
        let loc: string | null = null
        try {
          const redir = await this.fetchImpl(`${this.origin}${entry.path}`, {
            headers: {
              'User-Agent': BROWSER_USER_AGENT,
              Referer: episodeUrl,
              ...(cookies ? { Cookie: cookies } : {}),
            },
            redirect: 'manual',
            signal: AbortSignal.timeout(this.timeoutMs),
          })
          loc = redir.headers.get('location')
        } catch {
          continue
        }
        if (!loc || !/^https?:\/\//i.test(loc)) continue
        const ordered = orderEmbeds([loc])
        const embedUrl = ordered[0]
        if (!embedUrl) continue
        const resolved = await resolveEmbed(embedUrl, {
          fetchImpl: this.embedFetchImpl,
          timeoutMs: this.timeoutMs,
          referer: `${this.origin}/`,
        })
        if (!resolved) continue
        const source: NormalizedVideoSource = {
          provider: this.id,
          serverName: audio === 'dub' ? 'AniWorld (DE)' : 'AniWorld (SUB DE)',
          audio,
          format: resolved.format,
          quality: null,
          src: resolved.src,
          headers: resolved.headers,
          priority: ANIWORLD_PRIORITY,
          audioLanguage: audio === 'dub' ? 'de' : 'ja',
          hardsubLanguage: audio === 'dub' ? null : 'de',
        }
        return { sources: [source], subtitles: [] }
      }
      return EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
