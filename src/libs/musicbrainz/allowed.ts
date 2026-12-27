/**
 * The only fields of an answer that are kept, on disk or in a report. Gender,
 * areas (places of birth and death), tags, legal names and personal relations
 * are never held.
 */
import type { MbArtist, MbRecording, MbRelation } from './api.js'

const LINK_TYPES = new Set([
  'official homepage',
  'social network',
  'youtube',
  'wikidata',
])

/** Store artist pages: only to tell two namesakes apart. */
const STORE_TYPES = new Set([
  'streaming',
  'free streaming',
  'purchase for download',
])
const STORE_PAGE =
  /^https:\/\/(?:www\.deezer|music\.apple|itunes\.apple)\.com\//
/** Anime databases: a clue that the artist is the one in an anime. */
const ANIME_PAGE =
  /^https?:\/\/(?:www\.)?(?:anidb\.net|animenewsnetwork\.com|myanimelist\.net|vgmdb\.net)\//

const linkKept = (type: string, url: string) =>
  LINK_TYPES.has(type) ||
  (STORE_TYPES.has(type) && STORE_PAGE.test(url)) ||
  ANIME_PAGE.test(url)

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined)
  ) as T

const relationOf = (r: MbRelation): MbRelation[] => {
  const base = { type: r.type, direction: r.direction, ended: r.ended }
  if (r.url && linkKept(r.type, r.url.resource))
    return [defined({ ...base, url: { resource: r.url.resource } })]
  if (r.artist && r.type === 'member of band') {
    const { id, name } = r.artist
    return [defined({ ...base, artist: { id, name } })]
  }
  return []
}

const artistOf = (a: MbArtist & { score?: number }) => {
  const span = a['life-span']
  return defined({
    id: a.id,
    type: a.type,
    name: a.name,
    'sort-name': a['sort-name'],
    score: a.score,
    country: a.country,
    'life-span': span && defined({ begin: span.begin, end: span.end }),
    aliases: a.aliases
      ?.filter((x) => x.type !== 'Legal name')
      .map((x) => defined({ name: x.name, type: x.type })),
    relations: a.relations?.flatMap(relationOf),
  })
}

const recordingOf = (r: MbRecording): MbRecording =>
  defined({
    id: r.id,
    title: r.title,
    'artist-credit': r['artist-credit']?.map((c) =>
      defined({ artist: c.artist && { id: c.artist.id } })
    ),
  })

interface Answer {
  id?: string
  count?: number
  artists?: MbArtist[]
  recordings?: MbRecording[]
}

/** A search or lookup answer reduced to the allowed fields. */
export const allowedOnly = (body: unknown): unknown => {
  const answer = body as Answer
  if (answer.artists)
    return { count: answer.count, artists: answer.artists.map(artistOf) }
  if (answer.recordings)
    return {
      count: answer.count,
      recordings: answer.recordings.map(recordingOf),
    }
  return answer.id ? artistOf(answer as MbArtist) : {}
}
