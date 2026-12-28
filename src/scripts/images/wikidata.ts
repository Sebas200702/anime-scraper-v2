/**
 * Wikidata images: staff photos (P4084 -> P18), anime logos (P4086 -> P154) and
 * producer logos (P11490 -> P154), plus extra staff ids (P11227 AniList, P4985
 * TMDB) written to `.cache/images/wikidata/ids.json` (report only, no DB write).
 *
 * Usage: bun src/scripts/images/wikidata.ts [--dry] [--limit N]
 *        [--only staff,anime,producer]
 *   --limit applies per kind (number of target ids, gaps first).
 */
import { sql } from 'drizzle-orm'
import { createSparqlClient } from '../../libs/images/wikidata/client.js'
import { createDbWriter } from '../../libs/images/wikidata/db-writer.js'
import { transportGet } from '../../libs/images/wikidata/http.js'
import { type IdsReport, runWikidata } from '../../libs/images/wikidata/run.js'
import type { WikidataKind } from '../../libs/images/wikidata/sparql.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../libs/images/wikidata/state.js'

export interface WikidataArgs {
  dry: boolean
  limit: number
  only: WikidataKind[]
}

const KINDS: WikidataKind[] = ['staff', 'anime', 'producer']

export const parseWikidataArgs = (argv: readonly string[]): WikidataArgs => {
  const args: WikidataArgs = { dry: false, limit: 500, only: [...KINDS] }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--limit') {
      const n = Number(argv[++i])
      if (!Number.isInteger(n) || n <= 0) throw new Error('Invalid --limit')
      args.limit = n
    } else if (arg === '--only') {
      const parts = (argv[++i] ?? '').split(',').filter(Boolean)
      const bad = parts.filter((p) => !KINDS.includes(p as WikidataKind))
      if (bad.length > 0 || parts.length === 0)
        throw new Error(`Invalid --only: ${bad.join(',') || '(empty)'}`)
      args.only = parts as WikidataKind[]
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

export const TARGET_SQL = {
  // Used staff first (they appear on anime pages), then the rest.
  staff: (limit: number) => sql`
    SELECT s.mal_id AS id FROM staff s
    WHERE NOT EXISTS (SELECT 1 FROM staff_media m
      WHERE m.staff_id = s.mal_id AND m.media_type = 'poster'
        AND m.source IS DISTINCT FROM 'x')
    ORDER BY EXISTS (SELECT 1 FROM anime_staff a WHERE a.staff_id = s.mal_id) DESC,
      s.mal_id
    LIMIT ${limit}`,
  anime: (limit: number) => sql`
    SELECT a.mal_id AS id FROM anime a
    WHERE NOT EXISTS (SELECT 1 FROM anime_media m
      WHERE m.anime_id = a.mal_id AND m.media_type = 'clearlogo')
    ORDER BY a.members DESC NULLS LAST, a.mal_id
    LIMIT ${limit}`,
  producer: (limit: number) => sql`
    SELECT p.mal_id AS id FROM producer p
    WHERE NOT EXISTS (SELECT 1 FROM producer_media m
      WHERE m.producer_id = p.mal_id AND m.media_type = 'logo')
    ORDER BY p.mal_id
    LIMIT ${limit}`,
}

const COVERAGE_SQL = sql`SELECT
  (SELECT count(*) FROM staff_media WHERE media_type = 'poster')::int AS staff_poster,
  (SELECT count(*) FROM anime_media WHERE media_type = 'clearlogo')::int AS anime_clearlogo,
  (SELECT count(*) FROM producer_media WHERE media_type = 'logo')::int AS producer_logo`

const main = async () => {
  const args = parseWikidataArgs(process.argv.slice(2))
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const store = createJsonStore()
    const processed = await createProcessedSet(store)
    const targets: Partial<Record<WikidataKind, number[]>> = {}
    for (const kind of args.only) {
      const rows = await db.execute(TARGET_SQL[kind](args.limit * 4))
      targets[kind] = (rows.rows as { id: number }[])
        .map((r) => Number(r.id))
        .filter((id) => !processed.has(`${kind}:${id}`))
        .slice(0, args.limit)
    }

    const before = (await db.execute(COVERAGE_SQL)).rows[0]
    const ids = (await store.get<IdsReport>('ids')) ?? {
      generatedAt: '',
      staff: {},
    }
    const report = await runWikidata(targets, {
      client: createSparqlClient({ http: transportGet, store }),
      writer: await createDbWriter(),
      processed,
      dry: args.dry,
      ids,
      log: console.log,
    })
    ids.generatedAt = new Date().toISOString()
    await store.set('ids', ids)
    const after = (await db.execute(COVERAGE_SQL)).rows[0]

    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify(report, null, 2))
    console.log('coverage before:', JSON.stringify(before))
    console.log('coverage after: ', JSON.stringify(after))
  } finally {
    await closeDb()
  }
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
