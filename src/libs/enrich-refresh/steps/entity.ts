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
import { type Claimed, dropShared } from '../../entity-facts/social.js'
import { dropContradictedStarts } from '../../entity-facts/starts.js'
import { ownerTable } from '../../entity-facts/store.js'
import { writeRecords } from '../../entity-facts/write.js'
import type { SparqlClient } from '../../images/wikidata/client.js'
import { hasMagazines } from '../../magazines.js'
import { REFRESH_SOURCE } from '../state.js'
import type { Step } from '../types.js'
import { biographyLinks } from './biography-links.js'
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
): Step => {
  const name = `entity-facts:${kind}`
  const allLinks = biographyLinks(db)

  /**
   * No record says which memberships a person removed: only two artists this
   * step never tried can get one.
   */
  const untried = async (ids: number[]): Promise<Set<number>> => {
    const tried = await idsOf(
      db,
      sql`SELECT entity_id AS id FROM ingest.task
        WHERE source = ${REFRESH_SOURCE} AND task_type = ${name}`
    )
    const known = new Set(tried)
    return new Set(ids.filter((id) => !known.has(id)))
  }

  const held = () =>
    rowsOf<Claimed>(
      db,
      `SELECT staff_id AS person, url, site FROM staff_external_link
        WHERE site <> 'Wikipedia'
      UNION ALL SELECT coalesce(a.mal_id, -a.id), l.url, l.site
        FROM artist_external_link l JOIN artist a ON a.id = l.artist_id
        WHERE l.site <> 'Wikipedia'`
    )

  const run = async (ids: number[]) => {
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
      held: await held(),
      log: () => {},
    })
    const stats = built.stats[kind] as { failedChunks: number }
    const fresh =
      kind === 'artist' && !stats.failedChunks
        ? await untried(ids)
        : new Set<number>()
    built.members = built.members.filter(
      (m) => fresh.has(m.group) && fresh.has(m.member)
    )
    // A profile is one person's own only if the whole catalogue says so.
    if (kind === 'staff') {
      const due = new Set(ids)
      built.links = dropShared(await allLinks(), await held()).filter((l) =>
        due.has(l.id)
      )
    }
    await dropContradictedStarts(db, built.records)
    const totals = await writeRecords(built, db, false)
    return {
      filled:
        sum(totals.columns) +
        sum(totals.facts) +
        sum(totals.ids) +
        totals.members +
        totals.links,
      failed: stats.failedChunks ? ids : [],
    }
  }

  return {
    name,
    intervalDays: 90,
    batch: 5_000,
    candidates: () => candidates(db, kind),
    run,
  }
}
