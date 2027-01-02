import { createImpitFetch } from './impit-fetch.js'
import type {
  NormalizedVideoSource,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from './types.js'

const DEFAULT_HENTAIHAVEN_ORIGIN = 'https://hentaihaven.xxx'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_SLUG_CANDIDATES = 3
export const HENTAIHAVEN_PRIORITY = 29
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface HentaiHavenProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

const toSlug = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const buildSlugCandidates = (lookup: VideoProviderLookup): string[] => {
  const candidates: string[] = []
  const seen = new Set<string>()
  const rawTitles = [lookup.title ?? '', ...(lookup.synonyms ?? [])]
  for (const raw of rawTitles) {
    if (candidates.length >= MAX_SLUG_CANDIDATES) break
    const slug = toSlug(raw)
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    candidates.push(slug)
  }
  return candidates
}

const extractDirectHlsUrl = (html: string): string | null => {
  const unescaped = html.replace(/\\\//g, '/')
  const matches = [
    ...unescaped.matchAll(
      /https?:\/\/[^"'\s<>\\]+\.m3u8(?:\?[^"'\s<>\\]*)?/gi
    ),
  ].map((m) => m[0])

  const cleaned = [...new Set(matches)].filter(
    (u) => !/preview\.mp4/i.test(u)
  )
  const preferred = cleaned.find((u) => /(?:playlist|master)\.m3u8/i.test(u))
  return preferred ?? cleaned[0] ?? null
}

/**
 * HentaiHaven (adult-only, direct HLS `.m3u8`).
 * Strictly gated by `lookup.isAdult === true`: makes zero requests and returns
 * empty results for all non-adult anime.
 */
export class HentaiHavenProvider implements VideoSourceProvider {
  readonly id = 'hentaihaven' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: HentaiHavenProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_HENTAIHAVEN_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? createImpitFetch()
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
    if (!Number.isInteger(lookup.episodeNumber) || lookup.episodeNumber <= 0) {
      return EMPTY_RESULT
    }

    const slugs = buildSlugCandidates(lookup)
    if (slugs.length === 0) return EMPTY_RESULT

    try {
      for (const slug of slugs) {
        const pageUrl = `${this.origin}/watch/${slug}/episode-${lookup.episodeNumber}/`
        const res = await this.fetchImpl(pageUrl, {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Referer: `${this.origin}/`,
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        })
        if (!res.ok) continue

        const hlsUrl = extractDirectHlsUrl(await res.text())
        if (!hlsUrl) continue

        const source: NormalizedVideoSource = {
          provider: this.id,
          serverName: 'HentaiHaven (HLS)',
          audio: 'sub',
          format: 'hls',
          quality: '720p',
          src: hlsUrl,
          headers: {
            Referer: `${this.origin}/`,
            Origin: this.origin,
          },
          priority: HENTAIHAVEN_PRIORITY,
          audioLanguage: 'ja',
          hardsubLanguage: 'en',
        }
        return { sources: [source], subtitles: [] }
      }
      return EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
