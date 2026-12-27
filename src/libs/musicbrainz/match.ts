/**
 * Who an artist is: the MusicBrainz artist that has our name (or alias) and is
 * credited on a recording titled like one of our songs. A name never confirms.
 */
import {
  type ArtistSearch,
  type MbArtist,
  type RecordingSearch,
  artistSearchUrl,
  recordingSearchUrl,
} from './api.js'
import type { BrainzClient } from './client.js'
import {
  isCharacterCredit,
  isSameArtistName,
  searchName,
  titleForms,
  titleKeys,
} from './names.js'

export interface Subject {
  id: number
  name: string
  songs: string[]
}

export type Reason =
  | 'character-credit'
  | 'no-name'
  | 'name-only'
  | 'two-candidates'
  | 'too-many-namesakes'

export type Match =
  | {
      status: 'confirmed'
      artist: MbArtist
      /** Our songs found among the artist's recordings. */
      songs: string[]
      namesakes: number
    }
  | { status: 'doubtful'; reason: Reason; candidates: MbArtist[] }
  | { status: 'not-found'; reason: Reason }

const SPECIAL = /^\[.*\]$|^various artists$/i
const MAX_SONGS = 12
const MAX_CANDIDATES = 25

export const identify = async (
  subject: Subject,
  client: Pick<BrainzClient, 'get'>
): Promise<Match> => {
  if (isCharacterCredit(subject.name))
    return { status: 'not-found', reason: 'character-credit' }
  const url = artistSearchUrl(searchName(subject.name))
  const songs = subject.songs.filter((s) => titleKeys(s).length > 0)
  if (!url) return { status: 'not-found', reason: 'no-name' }
  const found = await client.get<ArtistSearch>(url)
  const same = found.artists.filter(
    (a) => !SPECIAL.test(a.name) && isSameArtistName(subject.name, a)
  )
  if (same.length === 0) return { status: 'not-found', reason: 'no-name' }
  // Namesakes past the page read could also pass: then nobody is certain.
  const cut =
    same.length > MAX_CANDIDATES ||
    (found.count > found.artists.length &&
      same.includes(found.artists.at(-1) as MbArtist))
  if (cut)
    return {
      status: 'doubtful',
      reason: 'too-many-namesakes',
      candidates: same.slice(0, MAX_CANDIDATES),
    }
  if (songs.length === 0)
    return { status: 'doubtful', reason: 'name-only', candidates: same }
  const titles = [...new Set(songs.slice(0, MAX_SONGS).flatMap(titleForms))]
  const { recordings } = await client.get<RecordingSearch>(
    recordingSearchUrl(
      same.map((a) => a.id),
      titles
    )
  )
  const passed = same.flatMap((artist) => {
    const keys = new Set(
      recordings
        .filter((r) =>
          r['artist-credit']?.some((c) => c.artist?.id === artist.id)
        )
        .flatMap((r) => titleKeys(r.title))
    )
    const held = songs.filter((s) => titleKeys(s).some((k) => keys.has(k)))
    return held.length ? [{ artist, songs: held }] : []
  })
  const [first, second] = passed
  if (!first)
    return { status: 'doubtful', reason: 'name-only', candidates: same }
  if (second)
    return {
      status: 'doubtful',
      reason: 'two-candidates',
      candidates: passed.map((p) => p.artist),
    }
  return { status: 'confirmed', ...first, namesakes: same.length }
}
