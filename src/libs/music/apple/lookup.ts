/** Apple lookup by track id, in the store the song's own link points to. */

const BATCH_SIZE = 100

export interface AppleRequest {
  appleId: string
  /** Country of the song's link; `null` tries `jp`, then `us`. */
  country: string | null
}

export interface AppleTrack {
  title: string | null
  artist: string | null
  album: string | null
  durationMs: number | null
  releaseDate: string | null
  artwork: string | null
  trackUrl: string | null
}

export type AppleGet = (url: string) => Promise<unknown>

interface RawResult {
  wrapperType?: string
  trackId?: number
  trackName?: string
  artistName?: string
  collectionName?: string
  trackTimeMillis?: number
  releaseDate?: string
  artworkUrl100?: string
  trackViewUrl?: string
}

export const appleCountry = (url?: string | null): string | null =>
  url
    ?.match(/^https?:\/\/(?:music|itunes)\.apple\.com\/([a-z]{2})\//i)?.[1]
    ?.toLowerCase() ?? null

export const lookupUrl = (ids: string[], country: string): string =>
  `https://itunes.apple.com/lookup?id=${ids.map(encodeURIComponent).join(',')}&country=${country}&entity=song`

/** Tracks whose id is one of the requested ones; anything else is ignored. */
export const parseLookup = (
  body: unknown,
  requested: string[]
): Map<string, AppleTrack> => {
  const results = (body as { results?: RawResult[] } | null)?.results
  if (!Array.isArray(results)) throw new Error('apple lookup: no results list')
  const wanted = new Set(requested)
  const found = new Map<string, AppleTrack>()
  for (const raw of results) {
    const id = String(raw.trackId)
    if (raw.wrapperType !== 'track' || !wanted.has(id)) continue
    found.set(id, {
      title: raw.trackName ?? null,
      artist: raw.artistName ?? null,
      album: raw.collectionName ?? null,
      durationMs: raw.trackTimeMillis ?? null,
      releaseDate: raw.releaseDate ?? null,
      artwork: raw.artworkUrl100?.replace('100x100', '600x600') ?? null,
      trackUrl: raw.trackViewUrl ?? null,
    })
  }
  return found
}

export const lookupTracks = async (
  requests: AppleRequest[],
  get: AppleGet
): Promise<Map<string, AppleTrack>> => {
  const found = new Map<string, AppleTrack>()
  const ask = async (ids: string[], country: string) => {
    const pending = [...new Set(ids)].filter((id) => !found.has(id))
    for (let i = 0; i < pending.length; i += BATCH_SIZE) {
      const batch = pending.slice(i, i + BATCH_SIZE)
      const body = await get(lookupUrl(batch, country))
      for (const [id, track] of parseLookup(body, batch)) found.set(id, track)
    }
  }
  const byCountry = new Map<string, string[]>()
  const unknown: string[] = []
  for (const { appleId, country } of requests) {
    if (!country) unknown.push(appleId)
    else byCountry.set(country, [...(byCountry.get(country) ?? []), appleId])
  }
  for (const [country, ids] of byCountry) await ask(ids, country)
  await ask(unknown, 'jp')
  await ask(unknown, 'us')
  return found
}
