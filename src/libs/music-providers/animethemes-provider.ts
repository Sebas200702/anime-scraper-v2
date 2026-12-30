import { normalizeText } from '../../utils/normalize.js'
import { createProviderFetch } from '../video-providers/provider-proxy.js'
import type {
  MusicLookup,
  MusicSourceProvider,
  NormalizedMusicSource,
} from './types.js'

const REST_URL = 'https://api.animethemes.moe/anime'
const GRAPHQL_URL = 'https://graphql.animethemes.moe/'
const REST_INCLUDE =
  'animethemes.song,animethemes.animethemeentries.videos.audio'
const REQUEST_TIMEOUT_MS = 10_000
const USER_AGENT = 'anime-music-resolver/1.0'

type Json = Record<string, unknown>
const obj = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {}
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const int = (value: unknown): number | undefined => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : undefined
}
const nodes = (connection: unknown): Json[] =>
  arr(obj(connection).edges).map((edge) => obj(obj(edge).node))

interface Video {
  id: number
  resolution: string
  videoUrl: string
  audioUrl?: string
}
interface Entry {
  id: number
  version: number
  videos: Video[]
}
interface Theme {
  type: string
  sequence?: number
  title: string
  entries: Entry[]
}

const parseThemes = (rawThemes: unknown[]): Theme[] =>
  rawThemes.map((raw) => {
    const theme = obj(raw)
    const song = obj(theme.song)
    const songTitle = obj(song.title)
    // REST: `song.title` is a string; GraphQL: `{ romaji, native }`.
    const title =
      typeof song.title === 'string'
        ? song.title
        : String(songTitle.romaji ?? songTitle.native ?? '')
    // REST: `animethemeentries`; GraphQL: `entries`.
    const rawEntries = theme.animethemeentries ?? theme.entries
    const entries = arr(rawEntries).flatMap((rawEntry) => {
      const entry = obj(rawEntry)
      const id = int(entry.id)
      if (id === undefined) return []
      const videoList = Array.isArray(entry.videos)
        ? entry.videos.map(obj)
        : nodes(entry.videos)
      const videos = videoList.flatMap((video) => {
        const videoId = int(video.id)
        if (videoId === undefined || typeof video.basename !== 'string') {
          return []
        }
        const audio = obj(video.audio)
        return [
          {
            id: videoId,
            resolution: String(video.resolution ?? ''),
            videoUrl: `https://v.animethemes.moe/${video.basename}`,
            ...(typeof audio.basename === 'string' && audio.basename
              ? { audioUrl: `https://a.animethemes.moe/${audio.basename}` }
              : {}),
          },
        ]
      })
      return [{ id, version: int(entry.version) ?? 1, videos }]
    })
    return {
      type: String(theme.type ?? '').toUpperCase(),
      sequence: int(theme.sequence),
      title,
      entries,
    }
  })

/** Lowercase, drop bracketed parts and everything that is not a letter/digit. */
const titleKey = (title: string): string =>
  normalizeText(
    title.replace(/[(（[【「『][^)）\]】」』]*[)）\]】」』]/gu, ' ')
  ).replace(/[^\p{L}\p{N}]+/gu, '')

/**
 * Same type and equal title key. The sequence never matches on its own (MAL
 * numbering drifts); it only picks between themes whose titles already agree.
 */
export const matchTheme = (
  lookup: Pick<MusicLookup, 'title' | 'type' | 'sequence'>,
  themes: readonly Theme[]
): Theme | undefined => {
  const key = titleKey(lookup.title)
  if (key === '') return undefined
  const candidates = themes.filter(
    (theme) => theme.type === lookup.type && titleKey(theme.title) === key
  )
  if (candidates.length <= 1) return candidates[0]
  return candidates.find((theme) => theme.sequence === lookup.sequence)
}

export interface AnimeThemesProviderOptions {
  /** Outbound fetch; defaults to the provider-proxy-aware fetch. */
  readonly fetch?: typeof fetch
}

export class AnimeThemesMusicProvider implements MusicSourceProvider {
  readonly id = 'animethemes'
  private readonly fetchFn: typeof fetch

  constructor(options: AnimeThemesProviderOptions = {}) {
    this.fetchFn = options.fetch ?? createProviderFetch()
  }

  private async fetchRest(malId: number): Promise<unknown[]> {
    const url = `${REST_URL}?filter[has]=resources&filter[site]=MyAnimeList&filter[external_id]=${malId}&include=${REST_INCLUDE}`
    const res = await this.fetchFn(url, {
      headers: { accept: 'application/json', 'user-agent': USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (res.status !== 200) throw new Error(`REST HTTP ${res.status}`)
    return arr(obj(await res.json()).anime)
  }

  private async fetchGraphql(malId: number): Promise<unknown[]> {
    const query = `{ filterAnimeByExternalSite(site: MAL, id: [${malId}]) {
      themes { id type sequence song { title { romaji native } }
        entries { id version
          videos { edges { node { id basename resolution audio { basename } } } } } }
    } }`
    const res = await this.fetchFn(GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (res.status !== 200) throw new Error(`GraphQL HTTP ${res.status}`)
    const body = obj(await res.json())
    if (arr(body.errors).length > 0) throw new Error('GraphQL returned errors')
    return arr(obj(body.data).filterAnimeByExternalSite)
  }

  /** REST first; any REST failure falls back to GraphQL. */
  private async fetchAnime(malId: number): Promise<unknown[]> {
    try {
      return await this.fetchRest(malId)
    } catch {
      return this.fetchGraphql(malId)
    }
  }

  async resolveMusic(lookup: MusicLookup): Promise<NormalizedMusicSource[]> {
    const animeList = await this.fetchAnime(lookup.animeMalId)
    // REST: `animethemes`; GraphQL: `themes`.
    const themes = animeList.flatMap((anime) =>
      parseThemes(arr(obj(anime).animethemes ?? obj(anime).themes))
    )
    const theme = matchTheme(lookup, themes)
    if (theme === undefined) return []
    return theme.entries.flatMap((entry) =>
      entry.videos.map(
        (video): NormalizedMusicSource => ({
          provider: this.id,
          kind: 'full',
          ...(video.audioUrl ? { audioUrl: video.audioUrl } : {}),
          videoUrl: video.videoUrl,
          resolution: video.resolution,
          songId: video.id,
          versionId: entry.id,
          version: entry.version,
        })
      )
    )
  }
}
