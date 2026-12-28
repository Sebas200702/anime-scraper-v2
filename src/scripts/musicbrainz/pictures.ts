import { type Artist, type Row } from '../../libs/musicbrainz/decide.js'
import { searchName, titleForms } from '../../libs/musicbrainz/names.js'
import { agreeing } from '../../libs/musicbrainz/second.js'
import type { Stores } from '../../libs/musicbrainz/stores.js'
import { forEach } from './forEach.js'

const WORKERS = 12

/** Deezer's picture of an artist confirmed without asking it. */
export const picturePass = (
  rows: Row[],
  artists: Map<number, Artist>,
  stores: Stores
) =>
  forEach(
    'pictures',
    rows.filter((r) => r.record && r.by !== 'lone' && !r.picture),
    WORKERS,
    async (row) => {
      const artist = artists.get(row.id) as Artist
      const [title] = titleForms(artist.songs[0] ?? '')
      if (!title || row.match.status !== 'confirmed') return
      const found = row.match.artist
      const hit = (await stores.deezer(searchName(artist.name), title)).find(
        (h) => h.picture && agreeing(artist, [found], h)
      )
      if (hit?.picture)
        row.picture = {
          artistId: row.id,
          deezerId: hit.artistId,
          url: hit.picture,
        }
    }
  )
