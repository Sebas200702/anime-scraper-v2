import { type SQL, sql } from 'drizzle-orm'
import type {
  ExtraEntity,
  ExtraField,
  ExtraKind,
  ExtrasStore,
} from '../../../types/wikidataExtras.js'
import { chunk } from '../../../utils/chunk.js'
import { type FillTarget, fillMissing } from '../fill.js'

interface Db {
  execute(query: SQL): PromiseLike<{ rows: unknown[] }>
}

/**
 * The new columns are read through `to_jsonb`, so a dry run works before the
 * app's migration adds them.
 */
const LOAD: Record<ExtraKind, SQL> = {
  staff: sql`
    SELECT s.mal_id AS id, s.name, s.mal_id AS "malId",
      CASE WHEN count(*) OVER (PARTITION BY s.anilist_id) = 1
        THEN s.anilist_id END AS "anilistId",
      to_jsonb(s)->>'birthplace' AS birthplace,
      to_jsonb(s)->>'blood_type' AS blood_type,
      to_jsonb(s)->>'height' AS height
    FROM staff s ORDER BY s.mal_id`,
  // Two artists on one person are aliases or a mistake: neither is matched.
  artist: sql`
    SELECT a.id, a.name,
      CASE WHEN count(*) OVER (PARTITION BY a.mal_id) = 1
        THEN a.mal_id END AS "malId",
      CASE WHEN count(*) OVER (PARTITION BY a.mal_id) = 1
        AND (SELECT count(*) FROM staff t WHERE t.anilist_id = s.anilist_id) = 1
        THEN s.anilist_id END AS "anilistId",
      s.birthday AS "storedBirthday",
      to_jsonb(a)->>'kind' AS kind,
      to_jsonb(a)->>'country' AS country,
      to_jsonb(a)->>'birthday' AS birthday,
      to_jsonb(a)->>'formed_date' AS formed_date,
      to_jsonb(a)->>'formed_precision' AS formed_precision
    FROM artist a JOIN staff s ON s.mal_id = a.mal_id
    ORDER BY a.id`,
  // The company rule: a magazine shares `producer` ids.
  producer: sql`
    SELECT p.mal_id AS id,
      coalesce((SELECT min(t.title) FROM producer_title t
        WHERE t.producer_id = p.mal_id), '') AS name,
      p.mal_id AS "malId", NULL AS "anilistId",
      (to_regclass('public.magazine') IS NULL AND EXISTS (
        SELECT 1 FROM manga_producer mp WHERE mp.producer_id = p.mal_id))
        AS shared,
      to_jsonb(p)->>'website' AS website,
      to_jsonb(p)->>'country' AS country
    FROM producer p
    WHERE EXISTS (SELECT 1 FROM anime_producer ap WHERE ap.producer_id = p.mal_id)
    ORDER BY p.mal_id`,
}

const column = (
  table: FillTarget['table'],
  name: string,
  cast: FillTarget['cast'] = 'text'
): FillTarget => ({
  table,
  column: name,
  cast,
  ...(table === 'artist' ? { key: 'id' as const } : {}),
})

const TARGETS: Record<ExtraKind, Partial<Record<ExtraField, FillTarget>>> = {
  artist: {
    kind: column('artist', 'kind'),
    country: column('artist', 'country'),
    birthday: column('artist', 'birthday'),
    formed_date: column('artist', 'formed_date', 'date'),
    formed_precision: column('artist', 'formed_precision'),
  },
  staff: {
    birthplace: column('staff', 'birthplace'),
    blood_type: column('staff', 'blood_type'),
    height: column('staff', 'height', 'int'),
  },
  producer: {
    website: column('producer', 'website'),
    country: column('producer', 'country'),
  },
}

interface Row extends Record<string, unknown> {
  id: number
  name: string
  malId: number | null
  anilistId: number | null
  storedBirthday?: string | null
  shared?: boolean
}

const toEntity = ({
  id,
  name,
  malId,
  anilistId,
  storedBirthday,
  shared,
  ...current
}: Row): ExtraEntity => ({
  id: Number(id),
  name,
  malId: malId === null ? null : Number(malId),
  anilistId: anilistId === null ? null : Number(anilistId),
  storedBirthday: storedBirthday ?? null,
  shared: shared === true,
  current: current as ExtraEntity['current'],
})

export const createExtrasStore = (db: Db): ExtrasStore => ({
  async load(kind, limit) {
    const window = limit ? sql` LIMIT ${limit}` : sql``
    const { rows } = await db.execute(sql`${LOAD[kind]}${window}`)
    return (rows as Row[]).map(toEntity)
  },
  async fill(kind, field, rows) {
    const target = TARGETS[kind][field]
    if (!target) throw new Error(`${kind} has no column for ${field}`)
    return fillMissing(db, target, rows)
  },
  async addLinks(kind, links) {
    const table = sql.raw(`${kind}_external_link`)
    const owner = sql.raw(`${kind}_id`)
    let added = 0
    for (const batch of chunk(links, 1_000)) {
      const values = sql.join(
        batch.map(
          (l) =>
            sql`(${l.id}::int, ${l.site}::text, ${l.url}::text, ${l.type}::text)`
        ),
        sql`, `
      )
      const { rows } = await db.execute(sql`
        INSERT INTO ${table} (${owner}, site, url, type, source)
        SELECT v.id, v.site, v.url, v.type, 'wikidata'
        FROM (VALUES ${values}) AS v(id, site, url, type)
        ON CONFLICT (${owner}, url) DO NOTHING
        RETURNING 1`)
      added += rows.length
    }
    return added
  },
})
