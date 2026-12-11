export const ITUNES_SOURCE = 'itunes'
export const MUSICBRAINZ_SOURCE = 'musicbrainz'
/** Store art for singles/albums: below the anime-side sources (10-45). */
export const ITUNES_PRIORITY = 50
export const MUSICBRAINZ_PRIORITY = 55
export const ITUNES_STOREFRONTS = ['JP', 'US'] as const

export interface ItunesCandidate {
  title: string
  artist: string
  artwork: string
}

export const itunesUrl = (term: string, country: string): string => {
  const params = new URLSearchParams({
    term,
    entity: 'song',
    country,
    limit: '10',
  })
  return `https://itunes.apple.com/search?${params}`
}

interface ItunesJson {
  results?: {
    trackName?: string
    artistName?: string
    artworkUrl100?: string
  }[]
}

/** `…/100x100bb.jpg` is resizable: ask for 600 px. */
export const upscaleArtwork = (url: string): string =>
  url.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/i, '/600x600bb.$2')

export const parseItunes = (json: ItunesJson): ItunesCandidate[] => {
  const out: ItunesCandidate[] = []
  for (const r of json.results ?? []) {
    if (!r.trackName || !r.artistName || !r.artworkUrl100) continue
    if (!/^https:\/\/[^/]*mzstatic\.com\//i.test(r.artworkUrl100)) continue
    out.push({
      title: r.trackName,
      artist: r.artistName,
      artwork: upscaleArtwork(r.artworkUrl100),
    })
  }
  return out
}

export interface MusicBrainzCandidate {
  title: string
  artist: string
  releaseIds: string[]
}

export const musicBrainzUrl = (title: string, artist: string): string => {
  const esc = (v: string) => v.replace(/(["\\])/g, '\\$1')
  const params = new URLSearchParams({
    query: `recording:"${esc(title)}" AND artist:"${esc(artist)}"`,
    fmt: 'json',
    limit: '8',
  })
  return `https://musicbrainz.org/ws/2/recording?${params}`
}

interface MusicBrainzJson {
  recordings?: {
    title?: string
    'artist-credit'?: { name?: string; joinphrase?: string }[]
    releases?: { id?: string }[]
  }[]
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const parseMusicBrainz = (
  json: MusicBrainzJson
): MusicBrainzCandidate[] => {
  const out: MusicBrainzCandidate[] = []
  for (const r of json.recordings ?? []) {
    const artist = (r['artist-credit'] ?? [])
      .map((c) => `${c.name ?? ''}${c.joinphrase ?? ''}`)
      .join('')
      .trim()
    const releaseIds = (r.releases ?? [])
      .map((x) => x.id ?? '')
      .filter((id) => MBID.test(id))
    if (!r.title || !artist || releaseIds.length === 0) continue
    out.push({ title: r.title, artist, releaseIds })
  }
  return out
}

export const caaIndexUrl = (releaseId: string): string =>
  `https://coverartarchive.org/release/${releaseId}`

interface CaaJson {
  images?: {
    front?: boolean
    approved?: boolean
    image?: string
    thumbnails?: Record<string, string>
  }[]
}

/** The approved front cover (500 px thumbnail when there is one), as https. */
export const parseCaaFront = (json: CaaJson): string | undefined => {
  const front = (json.images ?? []).find((i) => i.front && i.approved !== false)
  const url =
    front?.thumbnails?.['500'] ?? front?.thumbnails?.large ?? front?.image
  if (!url) return undefined
  return url.replace(/^http:\/\//i, 'https://')
}
