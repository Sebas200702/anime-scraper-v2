import { createProviderFetch } from '../video-providers/provider-proxy.js'
import { classifyLyric } from './lrc.js'
import type { LyricsCandidate, MusicLyricsProvider } from './lyrics-types.js'
import {
  MIN_TITLE_SIMILARITY,
  artistSimilarity,
  titleSimilarity,
} from './similarity.js'
import type { MusicLookup } from './types.js'

// `/api/search/get/web` answers encrypted data; the plain variant does not.
const SEARCH_URL = 'https://music.163.com/api/search/get'
const LYRIC_URL = 'https://music.163.com/api/song/lyric'
const REQUEST_TIMEOUT_MS = 8_000
const HEADERS = {
  referer: 'https://music.163.com/',
  'user-agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
}

type Json = Record<string, unknown>
const asObject = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {}

/** NetEase Cloud Music: synced LRC plus an optional translation (`tlyric`). */
export class NeteaseLyricsProvider implements MusicLyricsProvider {
  readonly id = 'netease'
  private readonly fetchFn: typeof fetch

  constructor(options: { readonly fetch?: typeof fetch } = {}) {
    this.fetchFn = options.fetch ?? createProviderFetch()
  }

  private async getJson(url: URL): Promise<Json> {
    const res = await this.fetchFn(url, {
      headers: HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok)
      throw new Error(`netease ${url.pathname} answered ${res.status}`)
    return asObject(await res.json())
  }

  private async findSong(
    lookup: MusicLookup
  ): Promise<{ id: number; score: number } | undefined> {
    const url = new URL(SEARCH_URL)
    url.searchParams.set(
      's',
      [lookup.title, lookup.artists[0]].filter(Boolean).join(' ')
    )
    url.searchParams.set('type', '1')
    url.searchParams.set('limit', '10')
    url.searchParams.set('offset', '0')
    const songs = asObject((await this.getJson(url)).result).songs
    let best: { id: number; score: number; rank: number } | undefined
    for (const raw of Array.isArray(songs) ? songs : []) {
      const song = asObject(raw)
      const id = Number(song.id)
      const score = titleSimilarity(lookup.title, String(song.name ?? ''))
      if (!Number.isInteger(id) || score < MIN_TITLE_SIMILARITY) continue
      const names = (Array.isArray(song.artists) ? song.artists : []).map((a) =>
        String(asObject(a).name ?? '')
      )
      const rank =
        score +
        Math.max(0, ...names.map((n) => artistSimilarity(lookup.artists, n))) *
          0.01
      if (!best || rank > best.rank) best = { id, score, rank }
    }
    return best
  }

  async resolveLyrics(lookup: MusicLookup): Promise<LyricsCandidate | null> {
    const song = await this.findSong(lookup)
    if (!song) return null
    const url = new URL(LYRIC_URL)
    url.searchParams.set('id', String(song.id))
    url.searchParams.set('lv', '1')
    url.searchParams.set('tv', '-1')
    const body = await this.getJson(url)
    const { synced, plain } = classifyLyric(asObject(body.lrc).lyric as string)
    if (!synced && !plain) return null
    const { synced: tSynced, plain: tPlain } = classifyLyric(
      asObject(body.tlyric).lyric as string
    )
    const translation = tSynced ?? tPlain
    return {
      source: this.id,
      matchScore: song.score,
      ...(synced ? { synced } : {}),
      ...(plain ? { plain } : {}),
      ...(translation ? { translation } : {}),
    }
  }
}
