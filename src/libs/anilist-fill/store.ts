/** Fill-only writes of one page, with what they filled saved before commit. */
import { type SQL, sql } from 'drizzle-orm'
import { STAFF_CREDITS } from '../entity-facts/correct-plan.js'
import { startContradicted } from '../entity-facts/corrections.js'
import type { Db } from '../entity-facts/load.js'
import type { Kind } from './client.js'
import { type Record_, mapCharacter, mapStaff, sameEntity } from './map.js'
import type { Person } from './targets.js'

export interface TxDb extends Db {
  transaction<T>(run: (tx: Db) => Promise<T>): Promise<T>
}

export interface Outcome {
  filled: Record<string, number>
  rows: number
  mismatches: { id: number; anilistId: number; ours: string; theirs: string }[]
}

type Row = Record<string, unknown> & { id: number }

const rowsOf = async <T>(db: Db, query: SQL) =>
  (await db.execute(query)).rows as T[]

const current = (db: Db, kind: Kind, ids: SQL) =>
  rowsOf<Row>(
    db,
    kind === 'staff'
      ? sql`SELECT mal_id AS id, name,
          coalesce(name_native, family_name || given_name) AS native,
          coalesce(to_char(date_of_birth AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
            birthday) AS born,
          ARRAY(SELECT a.name FROM staff_alternative_name a
            WHERE a.staff_id = mal_id) AS aliases,
          gender, blood_type, birthplace, favorites, date_of_birth,
          active_from, active_to,
          EXISTS (SELECT 1 FROM staff_fact f WHERE f.staff_id = mal_id
            AND f.kind = 'occupation') AS has_occupation
        FROM staff WHERE mal_id IN (${ids})`
      : sql`SELECT mal_id AS id, name, name_kanji AS native,
          to_char(date_of_birth AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS born,
          ARRAY(SELECT n.nickname FROM character_nickname n
            WHERE n.character_id = mal_id) AS aliases,
          gender, blood_type, age, favorites, date_of_birth, about
        FROM "character" WHERE mal_id IN (${ids})`
  )

const empty = (v: unknown) => v === null || v === undefined || v === ''

const creditYears = async (db: Db, ids: SQL) =>
  new Map(
    (
      await rowsOf<{ id: number; years: number[] }>(
        db,
        sql`SELECT c.id, array_remove(array_agg(DISTINCT c.y), NULL) AS years
          FROM (${sql.raw(STAFF_CREDITS)}) c WHERE c.id IN (${ids})
          GROUP BY c.id`
      )
    ).map((r) => [Number(r.id), r.years])
  )

export const applyPage = async (
  db: TxDb,
  kind: Kind,
  people: Person[],
  records: Record_[],
  { write = false, saveUndo = async (_line: string) => {} } = {}
): Promise<Outcome> => {
  const out: Outcome = { filled: {}, rows: 0, mismatches: [] }
  const byId = new Map(records.map((r) => [r.id, r]))
  const ids = sql.join(
    people.map((p) => sql`${p.id}::int`),
    sql`, `
  )
  const years = kind === 'staff' ? await creditYears(db, ids) : new Map()
  await db.transaction(async (tx) => {
    const rows = new Map(
      (await current(tx, kind, ids)).map((r) => [Number(r.id), r])
    )
    const undo: unknown[] = []
    for (const person of people) {
      const row = rows.get(person.id)
      const got = byId.get(person.anilistId)
      if (!row || !got) continue
      const ours = {
        name: String(row.name),
        native: row.native as string | null,
        aliases: (row.aliases as string[] | null) ?? [],
        birthday: row.born as string | null,
      }
      if (!sameEntity(got, ours)) {
        out.mismatches.push({
          ...person,
          ours: ours.name,
          theirs: got.name.full ?? '',
        })
        continue
      }
      const map = kind === 'staff' ? mapStaff(got) : mapCharacter(got)
      const patch = Object.entries(map.columns).filter(([c]) => empty(row[c]))
      // Years are one fact: never mixed with ones we hold, never against credits.
      const from = map.columns.active_from as number | undefined
      const born = Number(ours.birthday?.slice(0, 4)) || null
      const keepYears =
        empty(row.active_from) &&
        empty(row.active_to) &&
        !(from && startContradicted(from, born, years.get(person.id) ?? []))
      const columns = patch.filter(
        ([c]) => !c.startsWith('active_') || keepYears
      )
      const jobs = row.has_occupation === false ? map.occupations : []
      if (!columns.length && !jobs.length) continue
      out.rows++
      for (const [c] of columns) out.filled[c] = (out.filled[c] ?? 0) + 1
      if (jobs.length) out.filled.occupation = (out.filled.occupation ?? 0) + 1
      if (!write) continue
      undo.push({
        kind,
        id: person.id,
        columns: Object.fromEntries(columns.map(([c]) => [c, row[c] ?? null])),
        occupations: jobs,
      })
      if (columns.length) {
        const table = kind === 'staff' ? 'staff' : '"character"'
        const set = sql.join(
          columns.map(([c, v]) => sql`${sql.identifier(c)} = ${v}`),
          sql`, `
        )
        await tx.execute(
          sql`UPDATE ${sql.raw(table)} SET ${set} WHERE mal_id = ${person.id}`
        )
      }
      for (const [position, value] of jobs.entries())
        await tx.execute(sql`INSERT INTO staff_fact
          (staff_id, kind, value, position, source)
          VALUES (${person.id}, 'occupation', ${value}, ${position}, 'anilist')
          ON CONFLICT DO NOTHING`)
    }
    if (undo.length) await saveUndo(JSON.stringify(undo) + '\n')
  })
  return out
}
