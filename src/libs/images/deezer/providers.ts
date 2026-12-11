export const DEEZER_SOURCE = 'deezer'
export const SPOTIFY_SOURCE = 'spotify'
/** Local to this source; lower number = preferred (see S2 priority chain). */
export const DEEZER_PRIORITY = 45
export const SPOTIFY_PRIORITY = 40

/** md5("") cover id: Deezer's "no cover" art. */
const DEEZER_EMPTY_COVER = 'd41d8cd98f00b204e9800998ecf8427e'

export interface DeezerCandidate {
  title: string
  artist: string
  cover: string
}

const esc = (value: string) => value.replace(/["\\]/g, ' ').trim()

export type SearchMode = 'fielded' | 'plain'

/**
 * `fielded`: `track:"t" artist:"a"` (exact-ish, often empty for romanized
 * titles). `plain`: free text `t a`, which Deezer matches far more loosely.
 * Without an artist the query is title only.
 */
export const deezerSearchUrl = (
  title: string,
  artist?: string,
  mode: SearchMode = 'fielded'
): string => {
  const parts =
    mode === 'plain'
      ? [esc(title), ...(artist ? [esc(artist)] : [])]
      : [
          `track:"${esc(title)}"`,
          ...(artist ? [`artist:"${esc(artist)}"`] : []),
        ]
  const params = new URLSearchParams({ q: parts.join(' '), limit: '10' })
  return `https://api.deezer.com/search?${params}`
}

interface DeezerJson {
  data?: {
    title?: string
    title_short?: string
    artist?: { name?: string }
    album?: { cover_xl?: string; cover_big?: string }
  }[]
  error?: { type?: string; message?: string; code?: number }
}

/** Deezer answers HTTP 200 with an `error` body when the IP quota is hit. */
export const isQuotaError = (json: DeezerJson): boolean =>
  json.error?.code === 4 || /quota/i.test(json.error?.message ?? '')

export const parseDeezer = (json: DeezerJson): DeezerCandidate[] => {
  const out: DeezerCandidate[] = []
  for (const r of json.data ?? []) {
    const artist = r.artist?.name
    const cover = r.album?.cover_xl ?? r.album?.cover_big
    if (!r.title || !artist || !cover) continue
    if (!/^https:\/\/[^/]*dzcdn\.net\//i.test(cover)) continue
    if (cover.includes(DEEZER_EMPTY_COVER)) continue
    out.push({ title: r.title, artist, cover })
    if (r.title_short && r.title_short !== r.title)
      out.push({ title: r.title_short, artist, cover })
  }
  return out
}

export const SPOTIFY_TRACK_URL =
  /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/[A-Za-z0-9]+/

export const spotifyOembedUrl = (trackUrl: string): string =>
  `https://open.spotify.com/oembed?${new URLSearchParams({ url: trackUrl })}`

interface OembedJson {
  thumbnail_url?: string
}

/** The 300 px thumbnail has a 640 px sibling under the same image id. */
export const upscaleSpotify = (url: string): string =>
  url.replace('/ab67616d00001e02', '/ab67616d0000b273')

export const parseOembed = (json: OembedJson): string | undefined => {
  const url = json.thumbnail_url
  if (!url || !/^https:\/\//i.test(url)) return undefined
  return upscaleSpotify(url)
}

const BRACKETS = /[(（[【]([^)）\]】]*)[)）\]】]/g

/**
 * Spellings one stored name may carry: as stored, without bracketed parts
 * ("Title (ウランのテーマ)" -> "Title"), the bracketed text itself (often the
 * original-script title), and without feat./dash suffixes.
 */
export const primaryName = (name: string): string =>
  name
    .replace(BRACKETS, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|featuring|with)\s.*$/i, '')
    .replace(/\s+[-–]\s+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim()

export const nameVariants = (name: string): string[] => {
  const base = name.trim()
  const outside = primaryName(base)
  const inside = [...base.matchAll(BRACKETS)]
    .map((m) => (m[1] ?? '').trim())
    // Only original-script text: "(TV Size)" style tags are not names.
    .filter((text) => /[^\x00-\u024f]/.test(text))
  return [...new Set([base, outside, ...inside])].filter((v) => v.length >= 2)
}

export const titleVariants = nameVariants
