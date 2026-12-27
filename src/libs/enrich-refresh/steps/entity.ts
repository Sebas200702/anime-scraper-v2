/**
 * `enrich:entity-facts`, one entry per kind. Its correction pass changes and
 * deletes rows, so it stays manual.
 */
import { sql } from 'drizzle-orm'
import type { EntityKind } from '../../../types/entityFacts.js'
import type { db as Database } from '../../db.js'
import type {
  ThemesArtist,
  ThemesLink,
} from '../../entity-facts/animethemes.js'
import { loadTargets } from '../../entity-facts/load.js'
import { buildRecords } from '../../entity-facts/run.js'
import type { Claimed } from '../../entity-facts/social.js'
import { ownerTable } from '../../entity-facts/store.js'
import { writeRecords } from '../../entity-facts/write.js'
import type { SparqlClient } from '../../images/wikidata/client.js'
import { hasMagazines } from '../../magazines.js'
import type { Step } from '../types.js'
import { idsOf } from './shared.js'

const sum = (counts: Record<string, number>) =>
  Object.values(counts).reduce((a, b) => a + b, 0)

const rowsOf = async <T>(db: typeof Database, query: string): Promise<T[]> =>
  (await db.execute(sql.raw(query))).rows as T[]

/** Owners with no fact yet. */
const candidates = async (db: typeof Database, kind: EntityKind) => {
  if (kind === 'magazine' && !(await hasMagazines(db))) return []
  const table = ownerTable(kind)
  const key = kind === 'artist' ? 'id' : 'mal_id'
  const studio =
    kind === 'studio'
      ? 'AND EXISTS (SELECT 1 FROM anime_producer w WHERE w.producer_id = t.mal_id)'
      : ''
  return idsOf(
    db,
    sql.raw(`SELECT t.${key} AS id FROM "${table}" t
      WHERE NOT EXISTS (SELECT 1 FROM ${table}_fact f
        WHERE f.${table}_id = t.${key}) ${studio}
      ORDER BY 1`)
  )
}

export const entityStep = (
  db: typeof Database,
  client: Pick<SparqlClient, 'query'>,
  kind: EntityKind,
  themes: () => Promise<ThemesArtist[]>
): Step => ({
  name: `entity-facts:${kind}`,
  intervalDays: 90,
  batch: 5_000,
  candidates: () => candidates(db, kind),
  async run(ids) {
    const built = await buildRecords([kind], {
      client,
      targets: () => loadTargets(db, kind, undefined, ids),
      themes: kind === 'artist' ? await themes() : [],
      themesLinks:
        kind === 'artist'
          ? await rowsOf<ThemesLink>(
              db,
              `SELECT e.artist_id AS "artistId",
                e.animethemes_id AS "animethemesId",
                a.mal_id IS NOT NULL AS "hasMalId"
              FROM artist_external_ids e JOIN artist a ON a.id = e.artist_id
              WHERE e.animethemes_id IS NOT NULL
                AND to_jsonb(a)->>'merged_into' IS NULL`
            )
          : [],
      held: await rowsOf<Claimed>(
        db,
        `SELECT staff_id AS person, url, site FROM staff_external_link
          WHERE site <> 'Wikipedia'
        UNION ALL SELECT coalesce(a.mal_id, -a.id), l.url, l.site
          FROM artist_external_link l JOIN artist a ON a.id = l.artist_id
          WHERE l.site <> 'Wikipedia'`
      ),
      log: () => {},
    })
    const totals = await writeRecords(built, db, false)
    const stats = built.stats[kind] as { failedChunks: number }
    return {
      filled:
        sum(totals.columns) +
        sum(totals.facts) +
        sum(totals.ids) +
        totals.members +
        totals.links,
      failed: stats.failedChunks ? ids : [],
    }
  },
})
