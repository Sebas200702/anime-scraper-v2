/** What one confirmed MusicBrainz artist would fill in. */
import { sameName } from '../artist-merge/names.js'
import { isPublicAlias } from '../entity-facts/aliases.js'
import { isSensitiveFact } from '../entity-facts/sensitive.js'
import { fold, isNativeScript, readValue } from '../entity-facts/values.js'
import type { Link } from '../wikidata-facts/extras/links.js'
import type { MbArtist } from './api.js'
import { officialLinks, wikidataIdOf } from './links.js'
import { searchName } from './names.js'

export interface Record_ {
  columns: Record<string, string | number>
  aliases: string[]
  links: Link[]
  musicbrainzId: string
  wikidataId: string | null
  /** MusicBrainz ids of the groups it belongs to and of its members. */
  groups: string[]
  members: string[]
}

const DATE = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/

const dateOf = (raw: string | null | undefined) => {
  const match = DATE.exec(raw ?? '')
  if (!match || Number(match[1]) < 1000) return null
  const [text, year = '', month, day] = match
  const precision = day ? 'day' : month ? 'month' : 'year'
  return {
    text,
    year: Number(year),
    full: `${year}-${month ?? '01'}-${day ?? '01'}`,
    precision,
  }
}

const KINDS: Record<string, string> = {
  Person: 'person',
  Group: 'group',
  Orchestra: 'group',
  Choir: 'group',
}

const columnsOf = (artist: MbArtist) => {
  const columns: Record<string, string | number> = {}
  const kind = KINDS[artist.type ?? '']
  if (kind) columns.kind = kind
  if (artist.country && /^(?!X)[A-Z]{2}$/.test(artist.country))
    columns.country = artist.country
  const begin = dateOf(artist['life-span']?.begin)
  const end = dateOf(artist['life-span']?.end)
  if (kind === 'person') {
    if (begin) columns.birthday = begin.text
    if (end) columns.death_date = end.text
  }
  if (kind === 'group') {
    if (begin) {
      columns.formed_date = begin.full
      columns.formed_precision = begin.precision
    }
    if (end && (!begin || end.year >= begin.year)) columns.active_to = end.year
  }
  return columns
}

/** Only the public name written another way; never a legal or birth name. */
const aliasesOf = (ours: string, artist: MbArtist, native?: string) => {
  const seen = new Set([ours, searchName(ours), native ?? ''].map(fold))
  const own = [ours, native ?? null]
  const names = [
    artist.name,
    ...(artist.aliases ?? [])
      .filter((a) => !/legal|search hint/i.test(a.type ?? ''))
      .map((a) => a.name),
  ]
  return names.flatMap((raw) => {
    const value = readValue(raw)
    if (!value || seen.has(fold(value))) return []
    if (isSensitiveFact('alias', value) || !isPublicAlias(value, own)) return []
    seen.add(fold(value))
    return [value]
  })
}

const bandsOf = (artist: MbArtist, direction: string) => [
  ...new Set(
    (artist.relations ?? []).flatMap((r) =>
      r.type === 'member of band' && r.direction === direction && r.artist
        ? [r.artist.id]
        : []
    )
  ),
]

export const recordOf = (ours: string, artist: MbArtist): Record_ => {
  const columns = columnsOf(artist)
  // The public name in its own script, when ours is its romanization.
  const native =
    isNativeScript(artist.name) && !sameName(searchName(ours), artist.name)
      ? artist.name
      : undefined
  if (native) columns.name_native = native
  return {
    columns,
    aliases: aliasesOf(ours, artist, native),
    links: officialLinks(artist.relations ?? []),
    musicbrainzId: artist.id,
    wikidataId: wikidataIdOf(artist.relations ?? []),
    groups: bandsOf(artist, 'forward'),
    members: bandsOf(artist, 'backward'),
  }
}
