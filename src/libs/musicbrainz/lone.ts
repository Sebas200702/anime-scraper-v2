/**
 * No song anywhere: only a distinctive name with a single MusicBrainz artist
 * and an independent clue is accepted.
 */
import { fold } from '../artist-merge/names.js'
import type { About } from './about.js'
import type { MbArtist } from './api.js'
import { searchName } from './names.js'

const HAN_ONLY = /^[\p{sc=Han}\s・]+$/u

const words = (name: string) => name.split(/\s+/).filter((w) => fold(w))

/** Written exactly as their main name, in its order, and not a common one. */
export const isDistinctive = (ours: string, artist: MbArtist): boolean => {
  const name = searchName(ours)
  if (fold(name) !== fold(artist.name)) return false
  const parts = words(name)
  if (artist.type === 'Person') {
    // A personal name in Han characters is shared by many people.
    if (HAN_ONLY.test(name)) return false
    return (
      parts.length > 1 &&
      fold(name).length >= 10 &&
      words(artist.name)[0]?.toLowerCase() === parts[0]?.toLowerCase()
    )
  }
  if (artist.type !== 'Group') return false
  return parts.length > 1 || fold(name).length >= 7
}

const yearOf = (artist: MbArtist) =>
  Number(artist['life-span']?.begin?.slice(0, 4)) || null

/** `years`: of the anime our songs play in. */
export const hasClue = (
  ours: string,
  years: number[],
  artist: MbArtist,
  about: About
): boolean => {
  const country = artist.country ?? about.country
  if (/[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(ours) && country !== 'JP')
    return false
  if (/\p{sc=Hangul}/u.test(ours) && country !== 'KR') return false
  if (about.anime) return true
  if (!about.musician && !about.group) return false
  const began = yearOf(artist) ?? (Number(about.inception?.slice(0, 4)) || null)
  if (!began || years.length === 0) return false
  // A person sings from ten years old; a group from the year it forms.
  return Math.max(...years) >= began + (artist.type === 'Person' ? 10 : 0)
}
