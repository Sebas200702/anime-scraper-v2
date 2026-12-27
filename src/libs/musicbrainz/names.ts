/** Which forms of our artist name and song titles are compared. */
import { fold, parseName, romaji, sameName } from '../artist-merge/names.js'
import type { MbArtist } from './api.js'

const CHARACTER =
  /[(（[【]\s*(?:c\.?\s*v\.?(?![a-z])|声[:：]|voice\s*[:：])|\bcv\s*[:：.]/i

/** "Character (CV: Person)": neither the character row nor the person. */
export const isCharacterCredit = (name: string): boolean => CHARACTER.test(name)

/**
 * The name to search and compare. A native form in parentheses is left out: it
 * may name the voice behind a character, so it never confirms on its own.
 */
export const searchName = (name: string): string => parseName(name).base.trim()

export const artistNames = (artist: MbArtist): string[] => [
  artist.name,
  artist['sort-name'] ?? '',
  ...(artist.aliases ?? []).map((a) => a.name),
]

export const isSameArtistName = (ours: string, artist: MbArtist): boolean => {
  const name = searchName(ours)
  return artistNames(artist).some((n) => fold(n) !== '' && sameName(name, n))
}

const QUOTED = /^\s*(?:[a-z]?\d*\s*:\s*)?["“](.+?)["”]\s*(\([^()]*\))?/i
const SIZE =
  /\s*[-~〜(（[]*\s*\b(?:tv|anime)[\s-]*(?:size|ver(?:sion|\.)?|edit)\b\.?\s*[-~〜)）\]]*\s*$/i
const NOTE = /^(?:.*\b(?:ver(?:sion|\.)?|edit|remaster(?:ed)?)\b.*)$/i
const PAREN = /^(.*?)\s*[(（]([^()（）]*)[)）]\s*$/
const NON_LATIN = /[^\P{L}\p{Script=Latin}]/u

/** The writings of one title: itself, or its romaji and native forms. */
export const titleForms = (title: string): string[] => {
  const quoted = QUOTED.exec(title)
  let text = quoted ? [quoted[1], quoted[2]].filter(Boolean).join(' ') : title
  text = text.replace(SIZE, '').trim()
  const paren = PAREN.exec(text)
  if (!paren?.[1]) return text ? [text] : []
  const [, base = '', inner = ''] = paren
  if (NOTE.test(inner)) return titleForms(base)
  if (!NON_LATIN.test(inner)) return [text]
  const native = inner
    .split(/[;；]/)
    .map((p) => p.trim())
    .filter((p) => NON_LATIN.test(p))
  return [base.trim(), ...native]
}

/** Comparison keys of a title; a lone latin letter says nothing. */
export const titleKeys = (title: string): string[] =>
  titleForms(title)
    .map(romaji)
    .filter((k) => k.length > 1 || NON_LATIN.test(k))

export const sameTitle = (a: string, b: string): boolean => {
  const other = new Set(titleKeys(b))
  return titleKeys(a).some((k) => other.has(k))
}
