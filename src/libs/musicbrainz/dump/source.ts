/** The index held in memory, answering what matching asks. */
import { nameKeys } from '../../artist-merge/names.js'
import type { MbArtist, Source } from '../api.js'
import { artistNames } from '../names.js'
import type { Credit } from './filter.js'

export const indexSource = (
  artists: Iterable<MbArtist>,
  credits: Iterable<Credit>
): Source => {
  const byId = new Map<string, MbArtist>()
  const byName = new Map<string, Set<string>>()
  for (const artist of artists) {
    byId.set(artist.id, artist)
    for (const key of artistNames(artist).flatMap(nameKeys))
      byName.set(key, (byName.get(key) ?? new Set()).add(artist.id))
  }
  const titles = new Map<string, Set<string>>()
  for (const { arid, title } of credits)
    titles.set(arid, (titles.get(arid) ?? new Set()).add(title))
  return {
    async namesakes(name) {
      const ids = new Set(
        nameKeys(name).flatMap((k) => [...(byName.get(k) ?? [])])
      )
      return [...ids].sort().map((id) => byId.get(id) as MbArtist)
    },
    async recordings(ids) {
      return ids.flatMap((arid) =>
        [...(titles.get(arid) ?? [])].map((title) => ({
          id: `${arid} ${title}`,
          title,
          'artist-credit': [{ artist: { id: arid } }],
        }))
      )
    },
    async artist(id) {
      const artist = byId.get(id)
      if (!artist) throw new Error(`Not in the index: ${id}`)
      return artist
    },
  }
}
