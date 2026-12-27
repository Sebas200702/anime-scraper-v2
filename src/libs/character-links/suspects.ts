/**
 * Character rows whose AniList link is in doubt, and dropping those links.
 */
import { type SQL, sql } from 'drizzle-orm'
import { genderFromBio } from './gender.js'

interface Db {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}

export interface Suspect {
  id: number
  name: string
  anilistId: number
  gender: string | null
  next: string | null
  why: 'wikidata' | 'contradiction'
}

const count = (words: string) =>
  `(SELECT count(*) FROM regexp_matches(c.about, '\\m(${words})\\M', 'gi'))`
const SHE = count('she|her|hers|herself')
const HE = count('he|him|his|himself')

/** The stored gender against a biography that only uses the other one. */
const CONTRADICTED = `(c.about IS NOT NULL AND (
  (c.gender = 'Male' AND ${SHE} >= 2 AND ${HE} = 0) OR
  (c.gender = 'Female' AND ${HE} >= 2 AND ${SHE} = 0)))`
const ONE_WORD = `c.name !~ '[ ,]'`
/** A MAL row whose Wikidata AniList ids do not include the linked one. */
const DIFFERS = `EXISTS (SELECT 1 FROM character_external_id w
    WHERE w.character_id = c.mal_id AND w.source = 'anilist')
  AND NOT EXISTS (SELECT 1 FROM character_external_id w
    WHERE w.character_id = c.mal_id AND w.source = 'anilist'
      AND w.value = e.anilist_id::text)`
const LINKED = `e.anilist_id IS NOT NULL AND c.mal_id < 1000000000`
const DOUBT = `${LINKED} AND ((${DIFFERS}) OR (${ONE_WORD} AND ${CONTRADICTED}))`
/** Doubt alone removes no link: another row holding its id does. */
const HELD = `(EXISTS (SELECT 1 FROM character_external o
    WHERE o.anilist_id = e.anilist_id AND o.character_id <> c.mal_id)
  OR EXISTS (SELECT 1 FROM "character" o
    WHERE o.anilist_id = e.anilist_id AND o.mal_id <> c.mal_id))`
const SUSPECT = `${DOUBT} AND ${HELD}`

const rowsOf = async <T>(db: Db, query: string): Promise<T[]> =>
  (await db.execute(sql.raw(query))).rows as T[]

export const loadSuspects = async (db: Db): Promise<Suspect[]> => {
  type Row = Omit<Suspect, 'next'> & { about: string | null }
  const rows = await rowsOf<Row>(
    db,
    `SELECT c.mal_id AS id, c.name, e.anilist_id AS "anilistId", c.gender,
       c.about, CASE WHEN ${DIFFERS} THEN 'wikidata' ELSE 'contradiction' END AS why
     FROM "character" c JOIN character_external e ON e.character_id = c.mal_id
     WHERE ${SUSPECT} ORDER BY c.mal_id`
  )
  return rows.map(({ about, ...row }) => ({
    ...row,
    next: genderFromBio(about),
  }))
}

/** The other contradictions: listed for review, never changed. */
export const loadOthers = (db: Db) =>
  rowsOf<{
    id: number
    name: string
    gender: string
    anilistId: number | null
  }>(
    db,
    `SELECT c.mal_id AS id, c.name, c.gender, e.anilist_id AS "anilistId"
     FROM "character" c
     LEFT JOIN character_external e ON e.character_id = c.mal_id
     WHERE (${CONTRADICTED} OR coalesce(${DOUBT}, false))
       AND NOT coalesce(${SUSPECT}, false) ORDER BY c.mal_id`
  )

/** Suspects whose AniList poster carries the linked id in its address. */
export const loadPictures = async (db: Db, suspects: Suspect[]) => {
  const posters = await rowsOf<{ id: number; src: string }>(
    db,
    `SELECT character_id AS id, src FROM character_media
     WHERE source = 'anilist' AND character_id IN
       (${suspects.map((s) => Number(s.id)).join(',') || 'NULL'})`
  )
  return suspects.filter((s) =>
    posters.some(
      (p) =>
        p.id === s.id && new RegExp(`/b?${s.anilistId}[-.][^/]*$`).test(p.src)
    )
  )
}

/** Each write applies only while the row still holds what was planned on. */
export const dropLinks = (
  db: { transaction<T>(run: (tx: Db) => Promise<T>): Promise<T> },
  suspects: Suspect[]
): Promise<number> =>
  db.transaction(async (tx) => {
    let dropped = 0
    for (const s of suspects) {
      const { rows } = await tx.execute(sql`UPDATE character_external
        SET anilist_id = NULL, updated_at = now()
        WHERE character_id = ${s.id} AND anilist_id = ${s.anilistId}
        RETURNING 1`)
      if (!rows.length) continue
      dropped++
      await tx.execute(sql`UPDATE "character" SET anilist_id = NULL
        WHERE mal_id = ${s.id} AND anilist_id = ${s.anilistId}`)
      await tx.execute(sql`UPDATE "character" SET gender = ${s.next}
        WHERE mal_id = ${s.id} AND gender IS NOT DISTINCT FROM ${s.gender}`)
    }
    return dropped
  })
