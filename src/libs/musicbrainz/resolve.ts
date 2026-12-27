/** One artist, start to end: who it is and what would be stored. */
import type { Fact } from '../../types/entityFacts.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import { type About, aboutItem } from './about.js'
import { type MbArtist, artistUrl } from './api.js'
import type { BrainzClient } from './client.js'
import { settledColumns } from './formation.js'
import { hasClue, isDistinctive } from './lone.js'
import { type Match, identify } from './match.js'
import { searchName, titleForms } from './names.js'
import { type Record_, recordOf } from './record.js'
import { type StoreHit, agreeing, bySecondSource } from './second.js'
import type { AppleId, Stores } from './stores.js'
import { wikidataDrafts } from './wikidata.js'

export interface Artist {
  id: number
  name: string
  songs: string[]
  current: Record<string, unknown>
  appleIds: AppleId[]
  years: number[]
}

export interface Deps {
  brainz: Pick<BrainzClient, 'get'>
  sparql: Pick<SparqlClient, 'query'>
  stores: Pick<Stores, 'linked' | 'deezer' | 'apple'>
}

export interface Row {
  id: number
  name: string
  songs: string[]
  match: Match
  /** What confirmed it. */
  by?: 'recording' | 'store' | 'lone'
  source?: string
  record?: Record_
  wikidataFacts: Fact[]
  /** Deezer's artist, a candidate only: nothing is downloaded. */
  picture?: { artistId: number; deezerId: string; url: string }
}

const ANIME = /(anidb\.net|animenewsnetwork\.com|myanimelist\.net|vgmdb\.net)\//

/** Songs asked of a store by name. */
const SEARCHED = 2

async function* storeHits(artist: Artist, stores: Deps['stores']) {
  if (artist.appleIds.length) yield await stores.linked(artist.appleIds)
  const name = searchName(artist.name)
  const titles = artist.songs.slice(0, SEARCHED).map(titleForms)
  for (const [first] of titles)
    if (first) yield await stores.deezer(name, first)
  for (const forms of titles) {
    if (forms[0]) yield await stores.apple(name, forms[0], 'us')
    const native = forms[1] ?? forms[0]
    if (native) yield await stores.apple(name, native, 'jp')
  }
}

const identity = async (
  artist: Artist,
  deps: Deps
): Promise<Pick<Row, 'match' | 'by' | 'source'> & { hit?: StoreHit }> => {
  const match = await identify(artist, deps.brainz)
  if (match.status === 'confirmed') return { match, by: 'recording' }
  if (match.status !== 'doubtful' || match.reason !== 'name-only')
    return { match }
  const { candidates } = match
  const lookup = (id: string) => deps.brainz.get<MbArtist>(artistUrl(id))
  const confirmed = (found: MbArtist, songs: string[]): Match => ({
    status: 'confirmed',
    artist: found,
    songs,
    namesakes: candidates.length,
  })
  for await (const hits of storeHits(artist, deps.stores)) {
    const found = await bySecondSource(artist, candidates, hits, lookup)
    if (found)
      return {
        match: confirmed(found.artist, [found.song]),
        by: 'store',
        source: found.hit.source,
        hit: found.hit,
      }
  }
  const [only] = candidates
  if (candidates.length !== 1 || !only || !isDistinctive(artist.name, only))
    return { match }
  const full = await lookup(only.id)
  const item = recordOf(artist.name, full).wikidataId
  const about: About = await aboutItem(item, deps.sparql)
  const anime = full.relations?.some((r) => ANIME.test(r.url?.resource ?? ''))
  const clues = { ...about, anime: about.anime || !!anime }
  return hasClue(artist.name, artist.years, only, clues)
    ? { match: confirmed(only, []), by: 'lone' }
    : { match }
}

const pictureOf = async (
  artist: Artist,
  found: MbArtist,
  stores: Deps['stores'],
  known?: StoreHit
): Promise<Row['picture']> => {
  let hit = known?.picture ? known : undefined
  const title = titleForms(artist.songs[0] ?? '')[0]
  if (!hit && title)
    hit = (await stores.deezer(searchName(artist.name), title)).find(
      (h) => h.picture && agreeing(artist, [found], h)
    )
  return hit?.picture
    ? { artistId: artist.id, deezerId: hit.artistId, url: hit.picture }
    : undefined
}

const isBlank = (v: unknown) => v === null || v === undefined || v === ''

export const resolveArtist = async (
  artist: Artist,
  deps: Deps
): Promise<Row> => {
  const { id, name, songs } = artist
  const { match, by, source, hit } = await identity(artist, deps)
  const row: Row = { id, name, songs, match, by, source, wikidataFacts: [] }
  if (match.status !== 'confirmed') return row
  const full = await deps.brainz.get<MbArtist>(artistUrl(match.artist.id))
  const record = recordOf(name, full)
  const item = record.wikidataId
  const { drafts, noLinks } = await wikidataDrafts(
    item ? [{ id, name, item }] : [],
    deps.sparql
  )
  const about = await aboutItem(item, deps.sparql)
  const draft = drafts.get(id)
  if (noLinks.has(id)) record.links = []
  record.columns = Object.fromEntries(
    Object.entries(
      settledColumns(record.columns, draft?.columns ?? {}, about.inception)
    ).filter(([column]) => isBlank(artist.current[column]))
  )
  row.record = record
  row.wikidataFacts = draft?.facts ?? []
  if (by !== 'lone')
    row.picture = await pictureOf(artist, full, deps.stores, hit)
  return row
}
