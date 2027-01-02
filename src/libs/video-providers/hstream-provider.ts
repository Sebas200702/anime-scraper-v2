import { type SlugCandidate, pickSeries } from './spanish-slug-match.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_HSTREAM_ORIGIN = 'https://hstream.moe'
const DEFAULT_TIMEOUT_MS = 8_000
export const HSTREAM_PRIORITY = 40
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface HStreamProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface HStreamPlayerResponse {
  readonly stream_url?: unknown
  readonly stream_domains?: unknown
  readonly extra_subtitles?: unknown
}

const asNonEmptyString = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

const extractEpisodeLinks = (html: string, origin: string): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  const seen = new Set<string>()
  const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(
    `<a\\b[^>]*href=["'](?:${escaped})?\\/hentai\\/([a-z0-9-]+)-(\\d+)["'][^>]*>`,
    'gi'
  )
  for (const match of html.matchAll(re)) {
    const baseSlug = match[1]?.trim()
    const ep = match[2]?.trim()
    if (!baseSlug || !ep) continue
    const slug = `${baseSlug}-${ep}`
    if (seen.has(slug)) continue
    seen.add(slug)
    const title = baseSlug.replace(/-/g, ' ').trim()
    if (title) candidates.push({ slug, title })
  }
  return candidates
}

const extractXsrfToken = (headers: Headers): string | null => {
  const cookies =
    typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  const raw = cookies
    .find((c) => c.startsWith('XSRF-TOKEN='))
    ?.split(';')[0]
    ?.slice('XSRF-TOKEN='.length)
  if (!raw) return null
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

const cookieHeaderOf = (headers: Headers): string => {
  const cookies =
    typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : []
  return cookies.map((c) => c.split(';')[0]).join('; ')
}

const extractEpisodeId = (html: string): string | null =>
  /id=["']e_id["'][^>]*value=["']([^"']+)["']/i.exec(html)?.[1] ??
  /value=["']([^"']+)["'][^>]*id=["']e_id["']/i.exec(html)?.[1] ??
  null

/**
 * HStream (adult-only, direct MP4 + synced VTT subtitles).
 * Strictly gated by `lookup.isAdult === true`: makes zero requests and returns
 * empty results for all non-adult anime.
 */
export class HStreamProvider implements VideoSourceProvider {
  readonly id = 'hstream' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: HStreamProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_HSTREAM_ORIGIN).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    if (lookup.isAdult !== true) return EMPTY_RESULT
    if (
      lookup.preferredAudio !== undefined &&
      !lookup.preferredAudio.includes('sub')
    ) {
      return EMPTY_RESULT
    }
    const title =
      lookup.title?.trim() ||
      lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
    if (!title) return EMPTY_RESULT

    try {
      const searchUrl = `${this.origin}/search?search=${encodeURIComponent(title)}`
      const searchRes = await this.fetchImpl(searchUrl, {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!searchRes.ok) return EMPTY_RESULT
      const searchHtml = await searchRes.text()

      const epSuffix = `-${lookup.episodeNumber}`
      const candidates = extractEpisodeLinks(searchHtml, this.origin).filter(
        (c) => c.slug.endsWith(epSuffix)
      )
      const slug = pickSeries(candidates, {
        title: lookup.title,
        synonyms: lookup.synonyms,
        year: lookup.year,
      })
      if (slug === null) return EMPTY_RESULT

      const epUrl = `${this.origin}/hentai/${slug}`
      const epRes = await this.fetchImpl(epUrl, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Referer: `${this.origin}/`,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!epRes.ok) return EMPTY_RESULT
      const xsrf = extractXsrfToken(epRes.headers)
      const cookie = cookieHeaderOf(epRes.headers)
      const epHtml = await epRes.text()
      const episodeId = extractEpisodeId(epHtml)
      if (!episodeId || !xsrf) return EMPTY_RESULT

      const apiRes = await this.fetchImpl(`${this.origin}/player/api`, {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          'X-XSRF-TOKEN': xsrf,
          Cookie: cookie,
          Referer: epUrl,
          Origin: this.origin,
        },
        body: JSON.stringify({ episode_id: episodeId }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!apiRes.ok) return EMPTY_RESULT
      const data = (await apiRes.json()) as HStreamPlayerResponse
      const streamUrl = asNonEmptyString(data.stream_url)
      const domains = Array.isArray(data.stream_domains)
        ? data.stream_domains
            .map((d) => asNonEmptyString(d))
            .filter((d): d is string => d !== null && /^https?:\/\//i.test(d))
        : []
      const domain = domains[0]?.replace(/\/+$/, '')
      if (!streamUrl || !domain) return EMPTY_RESULT

      const base = `${domain}/${streamUrl.replace(/^\/+/, '')}`
      const mp4Url = `${base}/x264.720p.mp4`
      const source: NormalizedVideoSource = {
        provider: this.id,
        serverName: 'HStream (SUB)',
        audio: 'sub',
        format: 'mp4',
        quality: '720p',
        src: mp4Url,
        headers: { Referer: `${this.origin}/` },
        priority: HSTREAM_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: null,
      }
      const subtitles: NormalizedSubtitleTrack[] = [
        {
          provider: this.id,
          language: 'en',
          label: 'English',
          src: `${base}/eng.vtt`,
        },
      ]
      return { sources: [source], subtitles }
    } catch {
      return EMPTY_RESULT
    }
  }
}
