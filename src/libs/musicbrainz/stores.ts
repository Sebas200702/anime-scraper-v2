/**
 * Apple and Deezer as second sources. Only artist, title, artist id and (for
 * Deezer) the artist picture's address are read and cached.
 */
import { createHash } from 'node:crypto'
import { sleep } from '../images/music/http.js'
import type { JsonStore } from '../images/music/state.js'
import { type AppleGet, lookupUrl } from '../music/apple/lookup.js'
import type { StoreHit } from './second.js'

export interface StoreDeps {
  store: JsonStore
  apple: AppleGet
  deezer: (url: string) => Promise<unknown>
  wait?: (ms: number) => Promise<void>
}

export interface AppleId {
  id: string
  country: string | null
}

type Json = Record<string, any>

/** Deezer allows 50 requests in 5 seconds: eight a second. */
const DEEZER_GAP = 125

const appleHits = (body: unknown): StoreHit[] =>
  ((body as Json)?.results ?? []).flatMap((r: Json) =>
    r.artistName && r.trackName && r.artistId
      ? [
          {
            source: 'apple',
            artist: r.artistName,
            title: r.trackName,
            artistId: String(r.artistId),
          },
        ]
      : []
  )

const deezerHits = (body: unknown): StoreHit[] =>
  ((body as Json)?.data ?? []).flatMap((r: Json) =>
    r.title && r.artist?.name && r.artist.id
      ? [
          {
            source: 'deezer',
            artist: r.artist.name,
            title: r.title,
            artistId: String(r.artist.id),
            ...(r.artist.picture_medium
              ? { picture: r.artist.picture_medium }
              : {}),
          },
        ]
      : []
  )

export const createStores = ({
  store,
  apple,
  deezer,
  wait = sleep,
}: StoreDeps) => {
  const cached = async (
    url: string,
    ask: () => Promise<StoreHit[]>
  ): Promise<StoreHit[]> => {
    const key = `s-${createHash('sha1').update(url).digest('hex')}`
    const hit = await store.get<StoreHit[]>(key)
    if (hit) return hit
    const hits = await ask()
    await store.set(key, hits)
    return hits
  }

  let next = 0
  /** Calls start a gap apart, without waiting for the one before. */
  const paced = async (url: string) => {
    const at = Math.max(Date.now(), next)
    next = at + DEEZER_GAP
    await wait(at - Date.now())
    return deezer(url)
  }

  const appleAsk = (url: string) =>
    cached(url, async () => appleHits(await apple(url)))

  const deezerAsk = async (url: string): Promise<StoreHit[]> => {
    for (let tries = 1; ; tries++) {
      const body = (await paced(url)) as Json
      if (!body?.error) return deezerHits(body)
      if (tries >= 8) throw new Error(`deezer error ${body.error.code}`)
      // Code 4 is the quota: every caller steps back.
      next = Math.max(next, Date.now() + 2_000 * tries)
    }
  }

  return {
    /** The tracks our songs are already linked to. */
    linked: async (ids: AppleId[]) => {
      const out: StoreHit[] = []
      for (const country of new Set(ids.map((i) => i.country ?? 'jp'))) {
        const list = ids
          .filter((i) => (i.country ?? 'jp') === country)
          .map((i) => i.id)
        out.push(...(await appleAsk(lookupUrl(list.slice(0, 50), country))))
      }
      return out
    },
    deezer: async (artist: string, title: string) => {
      const ask = (q: string) => {
        const url = `https://api.deezer.com/search?${new URLSearchParams({ q, limit: '25' })}`
        return cached(url, () => deezerAsk(url))
      }
      const bare = (v: string) => v.replace(/"/g, '')
      const hits = await ask(`artist:"${bare(artist)}" track:"${bare(title)}"`)
      // The field search misses some names; the plain one finds them.
      return hits.length ? hits : ask(`${bare(artist)} ${bare(title)}`)
    },
    apple: (artist: string, title: string, country: string) =>
      appleAsk(
        `https://itunes.apple.com/search?${new URLSearchParams({
          term: `${artist} ${title}`,
          country,
          media: 'music',
          entity: 'song',
          limit: '25',
        })}`
      ),
  }
}

export type Stores = ReturnType<typeof createStores>
