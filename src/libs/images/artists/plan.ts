/** Rows to write from the proven matches. */
import type { NewMedia } from '../../../types/index.js'
import type { AtArtist } from './animethemes.js'
import { EXCLUDED_IMAGES } from './exclusions.js'
import type { Match } from './match.js'

export interface IdRow {
  artistId: number
  animethemesId: number | null
  animethemesSlug: string | null
  malPersonId: number | null
  anilistId: number | null
  anidbId: number | null
  annId: number | null
}

export type IdColumns = Omit<IdRow, 'artistId'>

export interface IdWrites {
  inserts: IdRow[]
  updates: { artistId: number; set: Partial<IdColumns> }[]
}

const proven = (matches: Map<number, Match>, at: AtArtist[]) => {
  const byId = new Map(at.map((a) => [a.id, a]))
  const out: [number, AtArtist][] = []
  for (const [artistId, m] of matches) {
    const hit = m.status === 'proven' ? byId.get(m.at) : undefined
    if (hit) out.push([artistId, hit])
  }
  return out.sort((a, b) => a[0] - b[0])
}

const single = (ids: number[]) => (ids.length === 1 ? (ids[0] ?? null) : null)

export const idRows = (matches: Map<number, Match>, at: AtArtist[]): IdRow[] =>
  proven(matches, at).map(([artistId, a]) => ({
    artistId,
    animethemesId: a.id,
    animethemesSlug: a.slug,
    malPersonId: single(a.malPeople),
    anilistId: single(a.anilist),
    anidbId: single(a.anidb),
    annId: single(a.ann),
  }))

export const imageRows = (
  matches: Map<number, Match>,
  at: AtArtist[]
): NewMedia[] =>
  proven(matches, at).flatMap(([artistId, a]) =>
    a.image && !EXCLUDED_IMAGES.has(a.id)
      ? [
          {
            entityType: 'artist' as const,
            entityId: artistId,
            mediaType: 'poster',
            src: a.image,
            size: null,
            source: 'animethemes',
          },
        ]
      : []
  )

/** New rows are inserted whole; existing rows only gain their NULL columns. */
export const planIdWrites = (
  rows: IdRow[],
  existing: Map<number, Partial<IdRow>>
): IdWrites => {
  const out: IdWrites = { inserts: [], updates: [] }
  for (const row of rows) {
    const current = existing.get(row.artistId)
    if (!current) {
      out.inserts.push(row)
      continue
    }
    const { artistId, ...columns } = row
    const set = Object.fromEntries(
      Object.entries(columns).filter(
        ([k, v]) => v !== null && (current[k as keyof IdRow] ?? null) === null
      )
    ) as Partial<IdColumns>
    if (Object.keys(set).length) out.updates.push({ artistId, set })
  }
  return out
}
