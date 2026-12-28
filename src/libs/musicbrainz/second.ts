/**
 * MusicBrainz has the name but not our song: a store (Apple, Deezer) that has
 * that artist with that song confirms it, when it leads to one MusicBrainz
 * artist (the only namesake, or the one linking the same store artist).
 */
import { fold, parseName, sameName } from '../artist-merge/names.js'
import type { MbArtist } from './api.js'
import { artistNames, sameTitle, searchName } from './names.js'

export interface StoreHit {
  source: 'apple' | 'deezer'
  artist: string
  title: string
  artistId: string
  picture?: string
}

export interface Evidence {
  name: string
  songs: string[]
}

const NATIVE = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u
const MAX_NAMESAKES = 10

/** Our native spelling and theirs disagree: another person or group. */
export const nativeConflict = (ours: string, artist: MbArtist): boolean => {
  const native = parseName(ours).native
  if (!native || !NATIVE.test(native) || !NATIVE.test(artist.name)) return false
  return !artistNames(artist).some((n) => fold(n) === fold(native))
}

/** The hit for one of our songs, by an artist written as ours or as theirs. */
export const agreeing = (
  subject: Evidence,
  candidates: MbArtist[],
  hit: StoreHit
): string | null => {
  const names = [searchName(subject.name), ...candidates.flatMap(artistNames)]
  if (!names.some((n) => fold(n) !== '' && sameName(n, hit.artist))) return null
  return subject.songs.find((s) => sameTitle(s, hit.title)) ?? null
}

const links = (artist: MbArtist, hit: StoreHit): boolean => {
  const host = hit.source === 'deezer' ? 'deezer\\.com' : 'apple\\.com'
  const url = new RegExp(`${host}/(?:.*/)?artist/(?:[^/]+/)?(?:id)?(\\d+)`)
  return !!artist.relations?.some(
    (r) => url.exec(r.url?.resource ?? '')?.[1] === hit.artistId
  )
}

export const bySecondSource = async (
  subject: Evidence,
  candidates: MbArtist[],
  hits: StoreHit[],
  lookup: (id: string) => Promise<MbArtist>
): Promise<{ artist: MbArtist; song: string; hit: StoreHit } | null> => {
  const fitting = candidates.filter((c) => !nativeConflict(subject.name, c))
  if (fitting.length === 0 || candidates.length > MAX_NAMESAKES) return null
  for (const hit of hits) {
    const song = agreeing(subject, fitting, hit)
    if (!song) continue
    if (candidates.length === 1)
      return { artist: candidates[0] as MbArtist, song, hit }
    const linked: MbArtist[] = []
    for (const candidate of fitting)
      if (links(await lookup(candidate.id), hit)) linked.push(candidate)
    if (linked.length === 1) return { artist: linked[0] as MbArtist, song, hit }
  }
  return null
}
