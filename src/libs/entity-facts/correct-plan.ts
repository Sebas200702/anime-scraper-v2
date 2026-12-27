/** What the rules would change in the loaded rows. */
import { sql } from 'drizzle-orm'
import { hasMagazines } from '../magazines.js'
import { isPublicAlias } from './aliases.js'
import { mapAgency, startContradicted } from './corrections.js'
import type { Db } from './load.js'
import { fold, isHandle, tidyValue } from './values.js'

export interface Correction {
  table: string
  /** A column of the entity row; a fact row when null. */
  column: string | null
  /** The column, or the fact's kind. */
  label: string
  id: number
  old: string
  next: string | null
}

const year = (column: string) => `extract(year FROM ${column})::int`
const ANIME = `coalesce(a.year, ${year('a.aired_from')})`

/**
 * (staff id, year) of every credit that dates a person's own work. A dub is
 * dated by the original broadcast, so only Japanese voice roles count.
 */
export const STAFF_CREDITS = `
  SELECT c.staff_id AS id, ${ANIME} AS y FROM anime_staff c
    JOIN anime a ON a.mal_id = c.anime_id
  UNION SELECT v.staff_id, ${ANIME} FROM character_voice_actor v
    JOIN anime_character c ON c.character_id = v.character_id
    JOIN anime a ON a.mal_id = c.anime_id
    WHERE v.language = 'Japanese'
  UNION SELECT c.staff_id, coalesce(m.year, ${year('m.published_from')})
    FROM manga_staff c JOIN manga m ON m.mal_id = c.manga_id
  UNION SELECT r.mal_id, ${ANIME} FROM artist r
    JOIN music_artist x ON x.artist_id = r.id
    JOIN anime_music am ON am.music_id = x.music_id
    JOIN anime a ON a.mal_id = am.anime_id WHERE r.mal_id IS NOT NULL`

const BORN = `substring(coalesce(x.birthday, '') FROM '(1[89]\\d\\d|20\\d\\d)')::int`

const STARTS = {
  staff: `WITH credits AS (${STAFF_CREDITS})
    SELECT x.mal_id AS id, x.active_from AS start,
      coalesce(${year('x.date_of_birth')}, ${BORN}) AS born,
      array_remove(array_agg(DISTINCT c.y), NULL) AS years
    FROM staff x JOIN credits c ON c.id = x.mal_id
    WHERE x.active_from IS NOT NULL GROUP BY x.mal_id`,
  artist: `WITH credits AS (${STAFF_CREDITS}), own AS (
      SELECT x.artist_id AS id, ${ANIME} AS y FROM music_artist x
      JOIN anime_music am ON am.music_id = x.music_id
      JOIN anime a ON a.mal_id = am.anime_id
      UNION SELECT r.id, c.y FROM artist r JOIN credits c ON c.id = r.mal_id)
    SELECT x.id, x.active_from AS start,
      coalesce(${BORN}, (SELECT ${year('s.date_of_birth')} FROM staff s
        WHERE s.mal_id = x.mal_id)) AS born,
      array_remove(array_agg(DISTINCT c.y), NULL) AS years
    FROM artist x JOIN own c ON c.id = x.id
    WHERE x.active_from IS NOT NULL GROUP BY x.id`,
}

const rowsOf = async <T>(db: Db, query: string): Promise<T[]> =>
  (await db.execute(sql.raw(query))).rows as T[]

export const planCorrections = async (db: Db): Promise<Correction[]> => {
  const plan: Correction[] = []
  for (const [table, query] of Object.entries(STARTS)) {
    type Start = {
      id: number
      start: number
      born: number | null
      years: number[]
    }
    for (const row of await rowsOf<Start>(db, query))
      if (startContradicted(row.start, row.born, row.years))
        plan.push({
          table,
          column: 'active_from',
          label: 'active_from',
          id: Number(row.id),
          old: String(row.start),
          next: null,
        })
  }
  type Fact = { id: number; kind: string; value: string }
  const facts = async (owner: string) => ({
    table: `${owner}_fact`,
    rows: await rowsOf<Fact>(
      db,
      `SELECT ${owner}_id AS id, kind, value FROM ${owner}_fact ORDER BY 1, 2, 3`
    ),
  })
  const all = []
  const owners = ['staff', 'artist', 'character', 'producer']
  if (await hasMagazines(db)) owners.push('magazine')
  for (const owner of owners) all.push(await facts(owner))
  const names = new Map<string, number>()
  for (const { rows } of all)
    for (const r of rows)
      if (r.kind === 'agency' && !isHandle(r.value)) {
        const name = tidyValue(r.value)
        if (name) names.set(name, (names.get(name) ?? 0) + 1)
      }
  type Named = { id: number; name: string; native: string | null }
  const namesOf = async (query: string) =>
    new Map(
      (await rowsOf<Named>(db, query)).map((r) => [
        Number(r.id),
        [r.name, r.native],
      ])
    )
  const people: Record<string, Map<number, (string | null)[]>> = {
    staff_fact: await namesOf(
      'SELECT mal_id AS id, name, name_native AS native FROM staff'
    ),
    artist_fact: await namesOf(
      'SELECT id, name, name_native AS native FROM artist'
    ),
  }
  const credited = new Set(
    [...people.artist_fact!.values()].map(([name]) => fold(name ?? ''))
  )
  for (const { table, rows } of all)
    for (const { id, kind, value } of rows) {
      const tidy = tidyValue(value)
      const own = people[table]?.get(Number(id))
      const refused =
        kind === 'alias' && own && !isPublicAlias(value, own, credited)
      const next = refused
        ? null
        : kind === 'agency' && tidy && isHandle(tidy)
          ? mapAgency(tidy, names)
          : tidy
      if (next !== value)
        plan.push({ table, column: null, label: kind, id, old: value, next })
    }
  return plan
}
