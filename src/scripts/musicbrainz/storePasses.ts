/** Pass 3, the song asked of a store, and the pictures of the confirmed. */
import type { MbArtist, Source } from '../../libs/musicbrainz/api.js'
import {
  type Artist,
  type Row,
  onlyNamesake,
  storeDecision,
} from '../../libs/musicbrainz/decide.js'
import { searchName, titleForms } from '../../libs/musicbrainz/names.js'
import type { StoreHit } from '../../libs/musicbrainz/second.js'
import type { Stores } from '../../libs/musicbrainz/stores.js'
import { chunk } from '../../utils/chunk.js'
import { forEach } from './forEach.js'

/** Songs asked of a store by name. */
const SEARCHED = 2
const WORKERS = 12

export interface Open {
  row: Row
  artist: Artist
  only: MbArtist
}

export const openOnes = (rows: Row[], artists: Map<number, Artist>): Open[] =>
  rows.flatMap((row) => {
    const only = row.record ? null : onlyNamesake(row.match)
    return only ? [{ row, artist: artists.get(row.id) as Artist, only }] : []
  })

const decide = async (
  { row, artist, only }: Open,
  hits: StoreHit[],
  source: Source
): Promise<boolean> => {
  const found = await storeDecision(artist, only, hits, source)
  if (!found) return false
  row.match = found.match
  row.by = 'store'
  row.source = found.hit.source
  if (found.hit.picture)
    row.picture = {
      artistId: row.id,
      deezerId: found.hit.artistId,
      url: found.hit.picture,
    }
  return true
}

export const deezerPass = (open: Open[], stores: Stores, source: Source) =>
  forEach('deezer', open, WORKERS, async (one) => {
    const name = searchName(one.artist.name)
    for (const song of one.artist.songs.slice(0, SEARCHED)) {
      const [title] = titleForms(song)
      if (
        title &&
        (await decide(one, await stores.deezer(name, title), source))
      )
        return
    }
  })

/** The tracks we already link, fifty artists' worth per request. */
export const linkedPass = async (
  open: Open[],
  stores: Stores,
  source: Source
) => {
  const ids = open.flatMap((o) =>
    o.artist.appleIds.slice(0, 3).map((id) => ({ ...id, one: o }))
  )
  const byCountry = Object.values(Object.groupBy(ids, (i) => i.country ?? 'jp'))
  const batches = byCountry.flatMap((list) => chunk(list ?? [], 50))
  await forEach('apple ids', batches, 1, async (batch) => {
    const hits = await stores.linked(batch)
    for (const one of new Set(batch.map((i) => i.one)))
      if (!one.row.by) await decide(one, hits, source)
  })
}

/** The last resort, at Apple's pace. */
export const applePass = (
  open: Open[],
  stores: Stores,
  source: Source,
  checkpoint: () => Promise<unknown>
) => {
  let done = 0
  return forEach('apple', open, 1, async (one) => {
    if (++done % 100 === 0) await checkpoint()
    const name = searchName(one.artist.name)
    for (const song of one.artist.songs.slice(0, SEARCHED)) {
      const forms = titleForms(song)
      for (const [title, country] of [
        [forms[0], 'us'],
        [forms[1] ?? forms[0], 'jp'],
      ] as const)
        if (
          title &&
          (await decide(one, await stores.apple(name, title, country), source))
        )
          return
    }
  })
}
