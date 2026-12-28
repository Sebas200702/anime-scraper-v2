/** Who each artist is, and the row stored about a confirmed one. */
import type { Draft, Fact } from '../../types/entityFacts.js'
import type { About } from './about.js'
import type { MbArtist, Source } from './api.js'
import { settledColumns } from './formation.js'
import { hasClue, isDistinctive } from './lone.js'
import type { Match } from './match.js'
import { type Record_, recordOf } from './record.js'
import { type StoreHit, bySecondSource } from './second.js'
import type { AppleId } from './stores.js'

export interface Artist {
  id: number
  name: string
  songs: string[]
  current: Record<string, unknown>
  appleIds: AppleId[]
  years: number[]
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

/** MusicBrainz has the name once and our song nowhere in it. */
export const onlyNamesake = (match: Match): MbArtist | null =>
  match.status === 'doubtful' &&
  match.reason === 'name-only' &&
  match.candidates.length === 1
    ? (match.candidates[0] as MbArtist)
    : null

/** Its Wikidata item decides whether a lone distinctive name is accepted. */
export const loneCandidate = (
  artist: Artist,
  match: Match
): MbArtist | null => {
  const only = onlyNamesake(match)
  return only && isDistinctive(artist.name, only) ? only : null
}

const ANIME = /(anidb\.net|animenewsnetwork\.com|myanimelist\.net|vgmdb\.net)\//

export const loneAccepted = (
  artist: Artist,
  only: MbArtist,
  about: About
): boolean => {
  const anime = only.relations?.some((r) => ANIME.test(r.url?.resource ?? ''))
  const clues = { ...about, anime: about.anime || !!anime }
  return hasClue(artist.name, artist.years, only, clues)
}

export const confirmedMatch = (
  found: MbArtist,
  songs: string[],
  namesakes = 1
): Match => ({ status: 'confirmed', artist: found, songs, namesakes })

/** What the stores' hits say about an artist with one namesake. */
export const storeDecision = async (
  artist: Artist,
  only: MbArtist,
  hits: StoreHit[],
  source: Source
) => {
  const found = await bySecondSource(artist, [only], hits, (id) =>
    source.artist(id)
  )
  return found
    ? { match: confirmedMatch(found.artist, [found.song]), hit: found.hit }
    : null
}

const isBlank = (v: unknown) => v === null || v === undefined || v === ''

/** Only what is empty on our row is kept. */
export const fillRow = (
  row: Row,
  artist: Artist,
  full: MbArtist,
  wikidata: { draft?: Draft; noLinks: boolean; inception: string | null }
): Row => {
  const record = recordOf(artist.name, full)
  if (wikidata.noLinks) record.links = []
  record.columns = Object.fromEntries(
    Object.entries(
      settledColumns(
        record.columns,
        wikidata.draft?.columns ?? {},
        wikidata.inception
      )
    ).filter(([column]) => isBlank(artist.current[column]))
  )
  return { ...row, record, wikidataFacts: wikidata.draft?.facts ?? [] }
}
