/** Who lacks a picture, whose handle is theirs alone, and the writes. */
import { sql } from 'drizzle-orm'
import { chunk } from '../../../utils/chunk.js'
import type { db as Database } from '../../db.js'
import { handleOf } from './handle.js'

export const SOURCE = 'x'
/** Behind every other source and the column default: any other picture wins. */
const PRIORITY = 1_000

/** Staff with no picture and an X link, most credited first. */
export const pictureless = async (db: typeof Database): Promise<number[]> => {
  const { rows } = await db.execute(sql`
    WITH credit AS (
      SELECT staff_id FROM anime_staff
      UNION ALL SELECT staff_id FROM character_voice_actor
      UNION ALL SELECT staff_id FROM manga_staff
      UNION ALL SELECT a.mal_id FROM music_artist m
        JOIN artist a ON a.id = m.artist_id WHERE a.mal_id IS NOT NULL
    ), works AS (
      SELECT staff_id, count(*) AS n FROM credit GROUP BY staff_id
    )
    SELECT DISTINCT l.staff_id AS id, coalesce(w.n, 0) AS n
    FROM staff_external_link l
    LEFT JOIN works w ON w.staff_id = l.staff_id
    WHERE l.url ~* '^https?://(www\\.|mobile\\.)?(x|twitter)\\.com/'
      AND NOT EXISTS (
        SELECT 1 FROM staff_media m WHERE m.staff_id = l.staff_id)
    ORDER BY n DESC, id`)
  return rows.map((r) => Number(r.id))
}

/**
 * The handle of each staff id whose account nobody else in the catalogue
 * holds. An artist row with a `mal_id` is that same person.
 */
export const ownHandles = async (
  db: typeof Database
): Promise<Map<number, string>> => {
  const { rows } = await db.execute(sql`
    SELECT 's' || staff_id AS owner, staff_id AS id, url, id AS link
    FROM staff_external_link
    UNION ALL
    SELECT coalesce('s' || a.mal_id, 'a' || coalesce(a.merged_into, a.id)),
      NULL, l.url, l.id
    FROM artist_external_link l JOIN artist a ON a.id = l.artist_id
    UNION ALL
    SELECT 'p' || producer_id, NULL, url, id FROM producer_external_link
    UNION ALL
    SELECT 'm' || magazine_id, NULL, url, id FROM magazine_external_link
    ORDER BY link`)
  const owners = new Map<string, Set<string>>()
  const links: { id: number; handle: string }[] = []
  for (const row of rows) {
    const handle = handleOf(String(row.url))
    if (!handle) continue
    const key = handle.toLowerCase()
    owners.set(key, (owners.get(key) ?? new Set()).add(String(row.owner)))
    if (row.id !== null) links.push({ id: Number(row.id), handle })
  }
  const own = new Map<number, string>()
  for (const { id, handle } of links)
    if (!own.has(id) && owners.get(handle.toLowerCase())!.size === 1)
      own.set(id, handle)
  return own
}

/** Only for a person who still has no picture at all. */
export const addPicture = async (
  db: typeof Database,
  staffId: number,
  src: string
): Promise<number> => {
  const { rows } = await db.execute(sql`
    INSERT INTO staff_media (staff_id, media_type, src, source, priority)
    SELECT ${staffId}::int, 'poster', ${src}, ${SOURCE}, ${PRIORITY}
    WHERE NOT EXISTS (
      SELECT 1 FROM staff_media WHERE staff_id = ${staffId}::int)
    RETURNING 1`)
  return rows.length
}

export interface Linked {
  id: number
  staffId: number
  src: string
}

/** The stored pictures of this source, of the ids asked for. */
export const linkedPictures = async (
  db: typeof Database,
  ids?: number[]
): Promise<Linked[]> => {
  const out: Linked[] = []
  for (const part of ids ? chunk(ids, 1_000) : [undefined]) {
    const only = part
      ? sql`AND staff_id IN (${sql.join(
          part.map((id) => sql`${id}`),
          sql`, `
        )})`
      : sql``
    const { rows } = await db.execute(sql`
      SELECT id, staff_id AS "staffId", src FROM staff_media
      WHERE source = ${SOURCE} AND media_type = 'poster' ${only}
      ORDER BY staff_id, id`)
    out.push(...(rows as unknown as Linked[]))
  }
  return out
}

export const replacePicture = async (
  db: typeof Database,
  row: Linked,
  src: string
) =>
  db.execute(sql`UPDATE staff_media SET src = ${src}
    WHERE id = ${row.id} AND source = ${SOURCE}`)

export const retirePicture = async (db: typeof Database, row: Linked) =>
  db.execute(sql`DELETE FROM staff_media
    WHERE id = ${row.id} AND source = ${SOURCE}`)
