import { normalizeCharacterName } from '../../utils/characterName.js'
/** What an AniList record may fill, after the same checks as other sources. */
import { isSensitiveFact } from '../entity-facts/sensitive.js'
import { readValue } from '../entity-facts/values.js'

interface Day {
  year?: number | null
  month?: number | null
  day?: number | null
}

export interface Record_ {
  id: number
  name: { full?: string | null; native?: string | null }
  gender?: string | null
  dateOfBirth?: Day | null
  yearsActive?: number[] | null
  homeTown?: string | null
  bloodType?: string | null
  age?: string | null
  primaryOccupations?: string[] | null
  favourites?: number | null
  description?: string | null
}

export interface Ours {
  name: string
  native: string | null
  /** Other names we hold for the same row. */
  aliases?: string[]
  /** `YYYY-MM-DD`, when known. */
  birthday: string | null
}

export interface Mapped {
  columns: Record<string, string | number>
  occupations: string[]
}

const pad = (n: number) => String(n).padStart(2, '0')
const squeeze = (v: string | null | undefined) =>
  v?.normalize('NFKC').replace(/[\s・]/g, '') || null

const words = (v: string | null | undefined) =>
  normalizeCharacterName(v)?.split(' ') ?? []

/** Equal, or one holds all of two or more words of the other. */
const sameWords = (a: string[], b: string[]) => {
  const [few, many] = a.length < b.length ? [a, b] : [b, a]
  if (few.length === 0 || (few.length < 2 && many.length > 1)) return false
  return few.every((w) => many.includes(w))
}

/** A wrong id shows as another birthday, or as no name in common. */
export const sameEntity = (got: Record_, ours: Ours): boolean => {
  const { month, day } = got.dateOfBirth ?? {}
  const born = ours.birthday?.match(/^\d{4}-(\d\d-\d\d)/)?.[1]
  if (born && month && day && born !== `${pad(month)}-${pad(day)}`) return false
  const mine = [ours.name, ...(ours.aliases ?? [])]
  const native = squeeze(got.name.native)
  if (native && [ours.native, ...mine].some((v) => squeeze(v) === native))
    return true
  const theirs = words(got.name.full)
  return mine.some((v) => sameWords(theirs, words(v)))
}

const SOURCE = /\(Source:[^)]*\)/i

export const cleanDescription = (raw: string): string | null => {
  const text = raw
    .replace(/~![\s\S]*?!~/g, '')
    // An unclosed spoiler hides everything after it.
    .replace(/~![\s\S]*$/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/__|\*\*|~~~|(?<![\p{L}\p{N}])[*_]|[*_](?![\p{L}\p{N}])/gu, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (text.replace(SOURCE, '').trim().length < 40) return null
  return SOURCE.test(text) ? text : `${text}\n\n(Source: AniList)`
}

const GENDERS = new Set(['Male', 'Female', 'Non-binary', 'Agender'])
const PRIVATE =
  /politic|activist|priest|pastor|minister|monk|\bnun\b|imam|rabbi/i

const date = ({ year, month, day }: Day): string | null => {
  if (!year || !month || !day || year < 1 || year > 9999) return null
  const value = new Date(Date.UTC(2000, month - 1, day))
  value.setUTCFullYear(year)
  if (value.getUTCMonth() !== month - 1) return null
  return value.toISOString().slice(0, 10)
}

const common = (got: Record_): Mapped['columns'] => {
  const out: Mapped['columns'] = {}
  if (GENDERS.has(got.gender ?? '')) out.gender = got.gender!
  const blood = got.bloodType?.trim().toUpperCase()
  if (blood && /^(A|B|AB|O)$/.test(blood)) out.blood_type = blood
  if (typeof got.favourites === 'number') out.favorites = got.favourites
  const born = got.dateOfBirth ? date(got.dateOfBirth) : null
  if (born) out.date_of_birth = born
  return out
}

export const mapStaff = (got: Record_): Mapped => {
  const columns = common(got)
  const home = got.homeTown?.replace(/\s+/g, ' ').trim()
  if (home) columns.birthplace = home
  const [from, to] = got.yearsActive ?? []
  if (from && from > 1800) columns.active_from = from
  if (from && to && to >= from) columns.active_to = to
  const occupations = (got.primaryOccupations ?? []).flatMap((o) => {
    const value = readValue(o)?.toLowerCase()
    return value &&
      !PRIVATE.test(value) &&
      !isSensitiveFact('occupation', value)
      ? [value]
      : []
  })
  return { columns, occupations: [...new Set(occupations)] }
}

export const mapCharacter = (got: Record_): Mapped => {
  const columns = common(got)
  const age = got.age?.trim()
  if (age && /^\d{1,5}(\s*-\s*\d{0,5})?\+?$/.test(age)) columns.age = age
  const about = got.description ? cleanDescription(got.description) : null
  if (about) columns.about = about
  return { columns, occupations: [] }
}
