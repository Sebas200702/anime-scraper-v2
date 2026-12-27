/**
 * Índice de títulos del catálogo: alias por temporada, película y subtítulo.
 */
import type { NewsEntityType } from '../../types/news.js'

export interface CatalogRow {
  type: NewsEntityType
  id: number
  titles: string[]
  /** Nombres alternativos: ruidosos ("Far Away", "Project G"). */
  synonyms?: string[]
  members: number
  isAdult: boolean
}

export interface Entry {
  row: CatalogRow
  /** Alias derivado recortando temporada/parte (`season`) o subtítulo. */
  via: 'exact' | 'season' | 'subtitle'
  season: string | null
  synonym: boolean
}

export type CatalogIndex = Map<string, Entry[]>

const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/’/g, "'")
    .replace(/'s /g, ' ')
    .replace(/'/g, '')

export const tokens = (s: string): string[] =>
  fold(s).match(/[\p{L}\p{N}]+/gu) ?? []

export const norm = (s: string): string => tokens(s).join(' ').toLowerCase()

const ROMAN: Record<string, string> = { ii: '2', iii: '3', iv: '4' }

const ORDINALS: Record<string, string> = {
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
}

const DESIGNATORS: RegExp[] = [
  /\b(final) season\b/,
  /\b(\d+)(?:st|nd|rd|th) (?:season|stage|cour|installment|tv anime)\b/,
  /\b(second|third|fourth|fifth|sixth) (?:season|installment)\b/,
  /\b(?:season|temporada|part|cour) (\d+)\b/,
  /\b(?:temporada|parte) (final|\d+)\b/,
  // "Premieres April 3" ends in a day.
  /(?<!january|february|march|april|may|june|july|august|september|october|november|december)\s(ii|iii|iv|[2-9])$/,
]

/** "2nd Season" → "2", "Final Season" → "final", nada → null. */
export const designator = (text: string): string | null => {
  const value = norm(text)
  for (const re of DESIGNATORS) {
    const hit = re.exec(value)?.[1]
    if (hit) return ROMAN[hit] ?? ORDINALS[hit] ?? hit
  }
  return null
}

const SEASON_SUFFIX =
  /\s*(?:\(tv\)|(?:the )?final season|\d+(?:st|nd|rd|th) (?:season|stage)|season \d+|part \d+|\s(?:ii|iii|iv|[2-9]))\s*$/i
const MOVIE_SUFFIX = /\s*(?:the movie\b.*|movie:.*)$/i
const DERIVED_HEAD = /(spin[ -]?offs?|sequel|remake|live[ -]action)\s*$/i

const aliases = (title: string): [string, Entry['via']][] => {
  const out: [string, Entry['via']][] = [[title, 'exact']]
  let base = title
  while (SEASON_SUFFIX.test(base)) base = base.replace(SEASON_SUFFIX, '')
  if (base !== title) out.push([base, 'season'])
  const movie = base.replace(MOVIE_SUFFIX, '')
  if (movie !== base) out.push([movie, 'subtitle'])
  const head = base.split(':')[0]!
  // "X Spin-Off: …" no hace de "X Spin-Off" un título.
  if (head !== base && tokens(head).length >= 2 && !DERIVED_HEAD.test(head))
    out.push([head, 'subtitle'])
  return out
}

export const buildIndex = (rows: CatalogRow[]): CatalogIndex => {
  const index: CatalogIndex = new Map()
  for (const row of rows) {
    const season =
      row.titles.map((t) => designator(t)).find((d) => d !== null) ?? null
    const named = row.titles.map((title) => ({ title, synonym: false }))
    const also = (row.synonyms ?? []).map((title) => ({
      title,
      synonym: true,
    }))
    for (const { title, synonym } of [...named, ...also]) {
      for (const [alias, via] of aliases(title)) {
        const key = norm(alias)
        if (key.length < 4) continue
        const list = index.get(key) ?? []
        if (!list.some((e) => e.row === row))
          list.push({ row, via, season, synonym })
        index.set(key, list)
      }
    }
  }
  return index
}
