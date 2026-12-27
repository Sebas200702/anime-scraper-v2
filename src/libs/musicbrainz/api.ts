/** Request URLs and the parts of the answers that are read (core data only). */

export interface MbAlias {
  name: string
  type?: string | null
}

export interface MbRelation {
  type: string
  direction?: string
  ended?: boolean
  url?: { resource: string }
  artist?: { id: string; name: string }
}

export interface MbArtist {
  id: string
  name: string
  'sort-name'?: string
  type?: string | null
  country?: string | null
  'life-span'?: { begin?: string | null; end?: string | null }
  aliases?: MbAlias[] | null
  relations?: MbRelation[]
}

export interface MbRecording {
  id: string
  title: string
  'artist-credit'?: { artist?: { id: string } }[]
}

export interface ArtistSearch {
  count: number
  artists: MbArtist[]
}

export interface RecordingSearch {
  count: number
  recordings: MbRecording[]
}

const BASE = 'https://musicbrainz.org/ws/2'
export const SEARCH_LIMIT = 100

const escapeLucene = (value: string) =>
  value.replace(/[+\-!(){}[\]^"~*?:\\/&|]/g, '\\$&')

const quoted = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`

const search = (entity: string, query: string) =>
  `${BASE}/${entity}?${new URLSearchParams({
    query,
    fmt: 'json',
    limit: `${SEARCH_LIMIT}`,
  })}`

/** Every word of the name, in the artist's name, alias or sort name. */
export const artistSearchUrl = (name: string): string | null => {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  if (words.length === 0) return null
  const all = `(${words.map((w) => escapeLucene(w.toLowerCase())).join(' AND ')})`
  return search('artist', `artist:${all} OR alias:${all} OR sortname:${all}`)
}

export const recordingSearchUrl = (ids: string[], titles: string[]): string =>
  search(
    'recording',
    `arid:(${ids.join(' OR ')}) AND recording:(${titles.map(quoted).join(' OR ')})`
  )

export const artistUrl = (id: string): string =>
  `${BASE}/artist/${id}?inc=aliases+url-rels+artist-rels&fmt=json`
