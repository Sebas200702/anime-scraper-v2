import { resolveEmbed } from './embed-resolvers.js'
import { createImpitFetch } from './impit-fetch.js'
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

const DEFAULT_ANIMESAMA_ORIGIN = 'https://anime-sama.tv'
const DEFAULT_TIMEOUT_MS = 8_000
const MAX_RESOLVE_CANDIDATES = 3
export const ANIMESAMA_VIDEO_PRIORITY = 26
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

const HOST_RANK: readonly string[] = [
  'uqload',
  'vidmoly',
  'sibnet',
  'sendvid',
  'voe',
  'derricknationtop',
  'mp4upload',
  'okru',
]

export interface AnimeSamaVideoProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly embedFetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

interface LienResponse {
  readonly u?: unknown
}

const parseSearchCandidates = (
  html: string,
  origin: string
): SlugCandidate[] => {
  const candidates: SlugCandidate[] = []
  const seen = new Set<string>()
  const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(
    `<a\\b[^>]*href=["'](?:${escaped})?\\/catalogue\\/([a-z0-9-]+)\\/?["'][^>]*class=["'][^"']*asn-search-result[^"']*["'][^>]*>([\\s\\S]*?)<\\/a>`,
    'gi'
  )
  for (const match of html.matchAll(re)) {
    const slug = match[1]?.trim()
    const inner = match[2] ?? ''
    if (!slug || seen.has(slug)) continue
    const rawTitle =
      /<h3\b[^>]*class=["'][^"']*asn-search-result-title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i.exec(
        inner
      )?.[1] ?? ''
    const title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (!title) continue
    seen.add(slug)
    candidates.push({ slug, title })
  }
  return candidates
}

const parseEpisodeTokens = (html: string, episodeNumber: number): string[] => {
  const idx = episodeNumber - 1
  if (idx < 0) return []
  const tokens: string[] = []
  const seen = new Set<string>()
  for (const arrMatch of html.matchAll(
    /\beps\d+\s*=\s*\[([\s\S]*?)\]/gi
  )) {
    const body = arrMatch[1] ?? ''
    const items = [...body.matchAll(/["']([^"']+)["']/g)].map((m) => m[1] ?? '')
    const token = items[idx]?.trim()
    if (!token || seen.has(token)) continue
    seen.add(token)
    tokens.push(token)
  }
  return tokens
}

const parseEpsMeta = (html: string): Readonly<Record<string, string[]>> => {
  const match = /\bepsMeta\s*=\s*(\{[^;]*\})/.exec(html)
  if (!match?.[1]) return {}
  try {
    const parsed = JSON.parse(match[1]) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {}
    }
    return parsed as Record<string, string[]>
  } catch {
    return {}
  }
}

const parseJeton = (html: string): string | null =>
  /\bepsJeton\s*=\s*["']([^"']+)["']/.exec(html)?.[1]?.trim() ?? null

const hostPriority = (host: string): number => {
  const lower = host.toLowerCase()
  const idx = HOST_RANK.findIndex((prefix) => lower.includes(prefix))
  return idx >= 0 ? idx : HOST_RANK.length
}

const extractSeasonPaths = (html: string): string[] => {
  const paths: string[] = []
  const seen = new Set<string>()
  for (const m of html.matchAll(
    /panneauAnime\s*\(\s*["'][^"']*["']\s*,\s*["'](saison\d+)\/(?:vostfr|vf)["']\s*\)/gi
  )) {
    const p = m[1]?.toLowerCase()
    if (!p || p === 'url' || seen.has(p)) continue
    seen.add(p)
    paths.push(p)
  }
  return paths
}

/**
 * Anime-Sama video provider (`fr` VF dub + VOSTFR hardsub).
 * Resolves `lien:<id>` tokens through `/api/lien.php?j=&l=` and extracts
 * direct HLS/MP4 URLs via `embed-resolvers.ts` — never returns raw embeds.
 */
export class AnimeSamaVideoProvider implements VideoSourceProvider {
  readonly id = 'animesama' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly embedFetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: AnimeSamaVideoProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_ANIMESAMA_ORIGIN).replace(
      /\/+$/,
      ''
    )
    const defaultFetch = options.fetchImpl ?? createImpitFetch()
    this.fetchImpl = defaultFetch
    this.embedFetchImpl = options.embedFetchImpl ?? defaultFetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  private async searchSlug(lookup: VideoProviderLookup): Promise<string | null> {
    const title =
      lookup.title?.trim() ||
      lookup.synonyms?.find((value) => value.trim() !== '')?.trim()
    if (!title) return null

    const res = await this.fetchImpl(
      `${this.origin}/template-php/defaut/fetch.php`,
      {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Origin: this.origin,
          Referer: `${this.origin}/`,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: `query=${encodeURIComponent(title)}`,
        signal: AbortSignal.timeout(this.timeoutMs),
      }
    )
    if (!res.ok) return null
    const candidates = parseSearchCandidates(await res.text(), this.origin)
    if (candidates.length === 0) return null
    return pickSeries(candidates, {
      title: lookup.title,
      synonyms: lookup.synonyms,
      year: lookup.year,
    })
  }

  private async resolveTrack(
    slug: string,
    seasonPath: string,
    track: 'vf' | 'vostfr',
    episodeNumber: number
  ): Promise<NormalizedVideoSource | null> {
    const seasonUrl = `${this.origin}/catalogue/${encodeURIComponent(slug)}/${seasonPath}/${track}/`
    const pageRes = await this.fetchImpl(seasonUrl, {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Referer: `${this.origin}/catalogue/${encodeURIComponent(slug)}/`,
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (!pageRes.ok) return null

    const html = await pageRes.text()
    const jeton = parseJeton(html)
    const meta = parseEpsMeta(html)
    const rawTokens = parseEpisodeTokens(html, episodeNumber)
    if (!jeton || rawTokens.length === 0) return null

    const ordered = rawTokens
      .filter((t) => t.startsWith('lien:'))
      .map((t) => {
        const id = t.slice('lien:'.length)
        const host = meta[id]?.[0] ?? ''
        return { id, host, rank: hostPriority(host) }
      })
      .sort((a, b) => a.rank - b.rank)
      .slice(0, MAX_RESOLVE_CANDIDATES)

    const isDub = track === 'vf'
    const audio: VideoAudioTrack = isDub ? 'dub' : 'sub'

    for (const candidate of ordered) {
      const lienUrl = `${this.origin}/api/lien.php?j=${encodeURIComponent(jeton)}&l=${encodeURIComponent(candidate.id)}`
      const lienRes = await this.fetchImpl(lienUrl, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Origin: this.origin,
          Referer: seasonUrl,
          'Sec-Fetch-Site': 'same-origin',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Dest': 'empty',
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!lienRes.ok) continue

      const payload = (await lienRes.json()) as LienResponse
      const embedUrl = typeof payload?.u === 'string' ? payload.u.trim() : ''
      if (!embedUrl.startsWith('http')) continue

      const resolved = await resolveEmbed(embedUrl, {
        fetchImpl: this.embedFetchImpl,
        timeoutMs: this.timeoutMs,
        referer: `${this.origin}/`,
      })
      if (!resolved) continue

      return {
        provider: this.id,
        serverName: `Anime-Sama ${resolved.host} (${track.toUpperCase()})`,
        audio,
        format: resolved.format,
        quality: null,
        src: resolved.src,
        headers: resolved.headers,
        priority: ANIMESAMA_VIDEO_PRIORITY,
        audioLanguage: isDub ? 'fr' : 'ja',
        hardsubLanguage: isDub ? null : 'fr',
      }
    }

    return null
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    if (!Number.isInteger(lookup.episodeNumber) || lookup.episodeNumber <= 0) {
      return EMPTY_RESULT
    }

    const wantDub =
      lookup.preferredAudio === undefined ||
      lookup.preferredAudio.includes('dub')
    const wantSub =
      lookup.preferredAudio === undefined ||
      lookup.preferredAudio.includes('sub')
    if (!wantDub && !wantSub) return EMPTY_RESULT

    try {
      const slug = await this.searchSlug(lookup)
      if (!slug) return EMPTY_RESULT

      let seasonPath = 'saison1'
      const catRes = await this.fetchImpl(
        `${this.origin}/catalogue/${encodeURIComponent(slug)}/`,
        {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Referer: `${this.origin}/`,
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      )
      if (catRes.ok) {
        const seasons = extractSeasonPaths(await catRes.text())
        if (seasons.length > 0 && !seasons.includes('saison1')) {
          seasonPath = seasons[0] ?? 'saison1'
        }
      }

      const tasks: Promise<NormalizedVideoSource | null>[] = []
      if (wantDub) {
        tasks.push(this.resolveTrack(slug, seasonPath, 'vf', lookup.episodeNumber))
      }
      if (wantSub) {
        tasks.push(
          this.resolveTrack(slug, seasonPath, 'vostfr', lookup.episodeNumber)
        )
      }

      const settled = await Promise.all(tasks)
      const sources = settled.filter(
        (s): s is NormalizedVideoSource => s !== null
      )
      return sources.length > 0 ? { sources, subtitles: [] } : EMPTY_RESULT
    } catch {
      return EMPTY_RESULT
    }
  }
}
