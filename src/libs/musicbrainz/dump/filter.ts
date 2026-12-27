/**
 * What of the dumps is worth keeping: artists written like one of ours, and
 * their recordings titled like one of our songs.
 */
import { nameKeys } from '../../artist-merge/names.js'
import { allowedArtist } from '../allowed.js'
import type { MbArtist } from '../api.js'
import { artistNames, searchName, titleKeys } from '../names.js'
import { csvFields } from './csv.js'

export interface Wanted {
  names: Set<string>
  titles: Set<string>
}

export const wantedOf = (
  artists: { name: string; songs: string[] }[]
): Wanted => ({
  names: new Set(artists.flatMap((a) => nameKeys(searchName(a.name)))),
  titles: new Set(artists.flatMap((a) => a.songs.flatMap(titleKeys))),
})

/** One line of the artist dump, reduced to the allowed fields, or nothing. */
export const keptArtist = (line: string, wanted: Wanted): MbArtist | null => {
  const artist = allowedArtist(JSON.parse(line))
  const ours = artistNames(artist).some((n) =>
    nameKeys(n).some((k) => wanted.names.has(k))
  )
  return ours ? artist : null
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

export interface Credit {
  arid: string
  title: string
}

/** `ids` and `title` are the columns of the artist ids and recording name. */
export const keptCredits = (
  line: string,
  columns: { ids: number; title: number },
  artists: Set<string>,
  wanted: Wanted
): Credit[] => {
  // Most rows are of nobody we look for: skip them before parsing.
  const ids = line.match(UUID)?.filter((id) => artists.has(id))
  if (!ids?.length) return []
  const fields = csvFields(line)
  const title = fields[columns.title] ?? ''
  if (!titleKeys(title).some((k) => wanted.titles.has(k))) return []
  const credited = fields[columns.ids]?.match(UUID) ?? []
  return credited
    .filter((arid) => artists.has(arid))
    .map((arid) => ({ arid, title }))
}
