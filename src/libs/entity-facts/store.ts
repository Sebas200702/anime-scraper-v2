/** Fill-only writes of columns, facts, external ids, members and links. */
import { type SQL, sql } from 'drizzle-orm'
import type { EntityKind, Member } from '../../types/entityFacts.js'
import type { FillRow } from '../../types/wikidataFacts.js'
import { chunk } from '../../utils/chunk.js'
import { type FillTarget, fillMissing } from '../wikidata-facts/fill.js'
import type { Db } from './load.js'

const INTEGER = new Set(['active_from', 'active_to', 'height'])

export const ownerTable = (kind: EntityKind) =>
  kind === 'studio' || kind === 'magazine' ? 'producer' : kind

const values = <T>(rows: T[], row: (value: T) => SQL) =>
  sql.join(rows.map(row), sql`, `)

export const fillColumn = (
  db: Db,
  kind: EntityKind,
  column: string,
  rows: FillRow[]
): Promise<number> => {
  const table = ownerTable(kind) as FillTarget['table']
  return fillMissing(
    db,
    {
      table,
      column,
      cast: INTEGER.has(column) ? 'int' : 'text',
      ...(table === 'artist' ? { key: 'id' as const } : {}),
    },
    rows
  )
}

export interface FactRow {
  id: number
  kind: string
  value: string
  position: number
  source: string
}

/** Rows of one owner stay in one batch: a kind is written whole or not. */
const byOwner = <T extends { id: number }>(rows: T[]): T[][] => {
  const batches: T[][] = [[]]
  for (const [i, row] of rows.entries()) {
    const last = batches[batches.length - 1]!
    if (last.length >= 1_000 && rows[i - 1]?.id !== row.id) batches.push([row])
    else last.push(row)
  }
  return batches.filter((b) => b.length > 0)
}

/** Only kinds the owner has nothing of: a second run adds nothing. */
export const addFacts = async (
  db: Db,
  kind: EntityKind,
  rows: FactRow[]
): Promise<number> => {
  const table = sql.raw(`${ownerTable(kind)}_fact`)
  const owner = sql.raw(`${ownerTable(kind)}_id`)
  let added = 0
  for (const batch of byOwner(rows)) {
    const list = values(
      batch,
      (r) =>
        sql`(${r.id}::int, ${r.kind}::text, ${r.value}::text, ${r.position}::smallint, ${r.source}::text)`
    )
    const result = await db.execute(sql`
      INSERT INTO ${table} (${owner}, kind, value, position, source)
      SELECT v.id, v.kind, v.value, v.position, v.source
      FROM (VALUES ${list}) AS v(id, kind, value, position, source)
      WHERE NOT EXISTS (SELECT 1 FROM ${table} f
        WHERE f.${owner} = v.id AND f.kind = v.kind)
      ON CONFLICT DO NOTHING RETURNING 1`)
    added += result.rows.length
  }
  return added
}

export const addIds = async (
  db: Db,
  kind: EntityKind,
  rows: { id: number; source: string; value: string }[]
): Promise<number> => {
  const table = sql.raw(`${ownerTable(kind)}_external_id`)
  const owner = sql.raw(`${ownerTable(kind)}_id`)
  let added = 0
  for (const batch of chunk(rows, 1_000)) {
    const list = values(
      batch,
      (r) => sql`(${r.id}::int, ${r.source}::text, ${r.value}::text)`
    )
    const result = await db.execute(sql`
      INSERT INTO ${table} (${owner}, source, value) VALUES ${list}
      ON CONFLICT DO NOTHING RETURNING 1`)
    added += result.rows.length
  }
  return added
}

export const addMembers = async (db: Db, rows: Member[]): Promise<number> => {
  let added = 0
  for (const batch of chunk(rows, 1_000)) {
    const list = values(
      batch,
      (r) => sql`(${r.group}::int, ${r.member}::int, ${r.source}::text)`
    )
    const result = await db.execute(sql`
      INSERT INTO artist_member (group_id, member_id, source) VALUES ${list}
      ON CONFLICT DO NOTHING RETURNING 1`)
    added += result.rows.length
  }
  return added
}

export const addStaffLinks = async (
  db: Db,
  rows: { id: number; site: string; url: string }[]
): Promise<number> => {
  let added = 0
  for (const batch of chunk(rows, 1_000)) {
    const list = values(
      batch,
      (r) => sql`(${r.id}::int, ${r.site}::text, ${r.url}::text)`
    )
    const result = await db.execute(sql`
      INSERT INTO staff_external_link (staff_id, site, url, type, source)
      SELECT v.id, v.site, v.url, 'SOCIAL', 'biography'
      FROM (VALUES ${list}) AS v(id, site, url)
      ON CONFLICT (staff_id, url) DO NOTHING RETURNING 1`)
    added += result.rows.length
  }
  return added
}
