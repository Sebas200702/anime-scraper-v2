import { createProviderFetch } from '../video-providers/provider-proxy.js'
import type { LyricsCandidate, MusicLyricsProvider } from './lyrics-types.js'
import {
  MIN_TITLE_SIMILARITY,
  artistSimilarity,
  titleSimilarity,
} from './similarity.js'
import type { MusicLookup } from './types.js'

const SEARCH_URL = 'https://lrclib.net/api/search'
const REQUEST_TIMEOUT_MS = 8_000
const USER_AGENT = 'anime-music-resolver/1.0'
/** A synced entry outranks a plain one only within this score margin. */
const SYNCED_BONUS = 0.05

type Json = Record<string, unknown>
const asObject = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {}
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined

/** LRCLIB: synced LRC first, plain lyrics as the fallback of the same entry. */
export class LrclibLyricsProvider implements MusicLyricsProvider {
  readonly id = 'lrclib'
  private readonly fetchFn: typeof fetch

  constructor(options: { readonly fetch?: typeof fetch } = {}) {
    this.fetchFn = options.fetch ?? createProviderFetch()
  }

  async resolveLyrics(lookup: MusicLookup): Promise<LyricsCandidate | null> {
    const url = new URL(SEARCH_URL)
    url.searchParams.set('track_name', lookup.title)
    if (lookup.artists[0])
      url.searchParams.set('artist_name', lookup.artists[0])
    const res = await this.fetchFn(url, {
      headers: { 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`lrclib search answered ${res.status}`)
    const body = await res.json()

    let best: { candidate: LyricsCandidate; rank: number } | undefined
    for (const raw of Array.isArray(body) ? body : []) {
      const item = asObject(raw)
      const matchScore = titleSimilarity(
        lookup.title,
        String(item.trackName ?? '')
      )
      if (matchScore < MIN_TITLE_SIMILARITY || item.instrumental === true)
        continue
      const synced = text(item.syncedLyrics)
      const plain = text(item.plainLyrics)
      if (!synced && !plain) continue
      const rank =
        matchScore +
        (synced ? SYNCED_BONUS : 0) +
        artistSimilarity(lookup.artists, String(item.artistName ?? '')) * 0.01
      if (!best || rank > best.rank) {
        best = {
          rank,
          candidate: {
            source: this.id,
            matchScore,
            ...(synced ? { synced } : {}),
            ...(plain ? { plain } : {}),
          },
        }
      }
    }
    return best?.candidate ?? null
  }
}
