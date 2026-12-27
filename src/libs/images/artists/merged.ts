/**
 * Artists merged into another row (`artist.merged_into`). Each group counts as
 * its kept row: the hidden rows only add evidence and are never written.
 */
import type { NewMedia } from '../../../types/index.js'
import type { AtArtist } from './animethemes.js'
import type { ArtistRow, Match } from './match.js'
import { type IdColumns, type IdRow, idRows, imageRows } from './plan.js'

export type LoadedRow = ArtistRow & { mergedInto?: number | null }

export interface Broken {
  artistId: number
  reason: 'cycle' | 'missing'
}

/** The kept row a row ends in, or why the chain has no end. */
const resolve = (
  byId: Map<number, LoadedRow>,
  start: LoadedRow
): number | Broken['reason'] => {
  const seen = new Set<number>()
  let row = start
  while (row.mergedInto != null) {
    seen.add(row.id)
    const next = byId.get(row.mergedInto)
    if (!next) return 'missing'
    if (seen.has(next.id)) return 'cycle'
    row = next
  }
  return row.id
}

const unique = <T>(values: (T | null | undefined)[]) => [
  ...new Set(values.filter((v): v is T => v !== null && v !== undefined)),
]

export const foldMerged = (rows: LoadedRow[], ids: Map<number, IdRow>) => {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const groups = new Map<number, LoadedRow[]>()
  const broken: Broken[] = []
  for (const row of rows) {
    if (row.mergedInto == null) continue
    const end = resolve(byId, row)
    if (typeof end === 'number')
      groups.set(end, [...(groups.get(end) ?? []), row])
    else broken.push({ artistId: row.id, reason: end })
  }
  const kept: ArtistRow[] = rows
    .filter((r) => r.mergedInto == null)
    .map(({ mergedInto: _, ...row }) => {
      const hidden = groups.get(row.id)
      if (!hidden) return row
      const stored = hidden.map((h) => ids.get(h.id))
      return {
        ...row,
        animeIds: unique([row, ...hidden].flatMap((r) => r.animeIds)),
        titles: unique([row, ...hidden].flatMap((r) => r.titles)),
        hidden: hidden.map((h) => h.id),
        aliases: unique(hidden.map((h) => h.name)).filter(
          (n) => n !== row.name
        ),
        hiddenMalIds: unique(hidden.map((h) => h.malId)),
        ownAt: ids.get(row.id)?.animethemesId ?? null,
        hiddenAt: unique(stored.map((s) => s?.animethemesId)),
      }
    })
  const malOnHidden = kept
    .filter((r) => r.malId === null && r.hiddenMalIds?.length)
    .map((r) => ({ artistId: r.id, malIds: r.hiddenMalIds ?? [] }))
  return {
    rows: kept,
    broken,
    malOnHidden,
    stored: ids,
    taken: unique(rows.map((r) => r.malId)),
  }
}

export interface Conflict {
  artistId: number
  column: keyof IdColumns
}

const COLUMNS = [
  'animethemesId',
  'animethemesSlug',
  'malPersonId',
  'anilistId',
  'anidbId',
  'annId',
] as const

/** Ids and images to add, with the hidden rows' evidence on the kept row. */
export const groupWrites = (
  folded: ReturnType<typeof foldMerged>,
  matches: Map<number, Match>,
  at: AtArtist[],
  media: Set<string>
) => {
  const own = new Map(idRows(matches, at).map((r) => [r.artistId, r]))
  const conflicts: Conflict[] = []
  const withMedia = new Set([...media].map((k) => Number(k.split('|')[0])))
  const grouped = new Set<number>()
  for (const row of folded.rows) {
    if (!row.hidden) continue
    grouped.add(row.id)
    const match = matches.get(row.id)
    const atIds = unique([row.ownAt, ...(row.hiddenAt ?? [])])
    // Two AnimeThemes artists in one group may be two people: write nothing.
    if (atIds.length > 1 || match?.status === 'disagree') {
      own.delete(row.id)
      conflicts.push({ artistId: row.id, column: 'animethemesId' })
      continue
    }
    const sources = [
      own.get(row.id),
      ...row.hidden.map((id) => folded.stored.get(id)),
    ].filter((s): s is IdRow => !!s)
    if (!sources.length) continue
    const merged: Record<string, unknown> = { artistId: row.id }
    for (const column of COLUMNS) {
      const values = unique<number | string>(sources.map((s) => s[column]))
      if (values.length > 1) conflicts.push({ artistId: row.id, column })
      merged[column] = values.length === 1 ? values[0] : null
    }
    own.set(row.id, merged as unknown as IdRow)
  }
  const images: NewMedia[] = imageRows(matches, at).filter(
    (r) =>
      !media.has(`${r.entityId}|${r.src}`) &&
      !(grouped.has(r.entityId) && withMedia.has(r.entityId)) &&
      !conflicts.some(
        (c) => c.artistId === r.entityId && c.column === 'animethemesId'
      )
  )
  return {
    ids: [...own.values()].sort((a, b) => a.artistId - b.artistId),
    images,
    conflicts,
  }
}
