/** Fill-only writes of columns, facts, external ids, members and links. */
import { type SQL, sql } from 'drizzle-orm'
import type {
  AwardDetail,
  EntityKind,
  Member,
} from '../../types/entityFacts.js'
import type { FillRow } from '../../types/wikidataFacts.js'
import { chunk } from '../../utils/chunk.js'
import { type FillTarget, fillMissing } from '../wikidata-facts/fill.js'
import { MAX_AWARDS } from './draft.js'
import type { Db } from './load.js'

const INTEGER = new Set(['active_from', 'active_to', 'height'])

export const ownerTable = (kind: EntityKind) =>
  kind === 'studio' ? 'producer' : kind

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
  details?: AwardDetail[]
}

const hasDetails = async (db: Db, kind: EntityKind): Promise<boolean> => {
  const { rows } = await db.execute(sql`SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = ${`${ownerTable(kind)}_fact`}
      AND column_name = 'details'`)
  return rows.length > 0
}

/** Only rows without details yet; nothing while the column is missing. */
const addDetails = async (
  db: Db,
  kind: EntityKind,
  rows: FactRow[]
): Promise<number> => {
  const known = rows.filter((r) => r.details?.length)
  if (!known.length || !(await hasDetails(db, kind))) return 0
  const table = sql.raw(`${ownerTable(kind)}_fact`)
  const owner = sql.raw(`${ownerTable(kind)}_id`)
  let filled = 0
  for (const batch of chunk(known, 500)) {
    const list = values(
      batch,
      (r) =>
        sql`(${r.id}::int, ${r.kind}::text, ${r.value}::text, ${JSON.stringify(r.details)}::jsonb)`
    )
    const result = await db.execute(sql`
      UPDATE ${table} f SET details = v.details
      FROM (VALUES ${list}) AS v(id, kind, value, details)
      WHERE f.${owner} = v.id AND f.kind = v.kind AND f.value = v.value
        AND f.details IS NULL RETURNING 1`)
    filled += result.rows.length
  }
  return filled
}

/**
 * Awards an owner lacks go after the ones it has, up to the cap; owners with
 * awards of another source are left alone. Details fill empty ones.
 */
export const addAwards = async (
  db: Db,
  kind: EntityKind,
  rows: FactRow[]
): Promise<{ added: number; detailed: number }> => {
  const table = sql.raw(`${ownerTable(kind)}_fact`)
  const owner = sql.raw(`${ownerTable(kind)}_id`)
  let added = 0
  for (const batch of byOwner(rows)) {
    const list = values(
      batch,
      (r) =>
        sql`(${r.id}::int, ${r.value}::text, ${r.position}::int, ${r.source}::text)`
    )
    const result = await db.execute(sql`
      WITH v(id, value, position, source) AS (VALUES ${list}),
      held AS (
        SELECT ${owner} AS id, count(*) AS n, max(position) AS last,
          bool_or(source <> 'wikidata') AS other
        FROM ${table} WHERE kind = 'award'
          AND ${owner} IN (SELECT id FROM v)
        GROUP BY 1
      ),
      fresh AS (
        SELECT v.*, row_number() OVER (PARTITION BY v.id ORDER BY v.position) AS k
        FROM v WHERE NOT EXISTS (SELECT 1 FROM ${table} f
          WHERE f.${owner} = v.id AND f.kind = 'award' AND f.value = v.value)
      )
      INSERT INTO ${table} (${owner}, kind, value, position, source)
      SELECT n.id, 'award', n.value,
        (coalesce(h.last, -1) + n.k)::smallint, n.source
      FROM fresh n LEFT JOIN held h ON h.id = n.id
      WHERE NOT coalesce(h.other, false)
        AND coalesce(h.n, 0) + n.k <= ${MAX_AWARDS}
      ON CONFLICT DO NOTHING RETURNING 1`)
    added += result.rows.length
  }
  return { added, detailed: await addDetails(db, kind, rows) }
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
  await addDetails(db, kind, rows)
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
