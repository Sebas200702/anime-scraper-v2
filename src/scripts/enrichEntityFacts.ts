/**
 * Facts, external ids and members of staff, artists, characters, studios and
 * magazines from Wikidata, biographies and AnimeThemes. Fill-only.
 *
 * Usage: bun src/scripts/enrichEntityFacts.ts [--dry] [--limit N]
 *        [--only staff,artist,character,studio,magazine] [--out file.json]
 *        [--gap-ms N] [--allow-remote] [--awards]
 *
 * `--awards` writes only the awards of staff and artists, with year and work.
 */
import { existsSync } from 'node:fs'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { CONFIG } from '../config/config.js'
import type {
  ThemesArtist,
  ThemesLink,
} from '../libs/entity-facts/animethemes.js'
import { planCorrections } from '../libs/entity-facts/correct-plan.js'
import { type Db, loadTargets } from '../libs/entity-facts/load.js'
import { buildRecords } from '../libs/entity-facts/run.js'
import type { Claimed } from '../libs/entity-facts/social.js'
import { writeAwards, writeRecords } from '../libs/entity-facts/write.js'
import { createSparqlClient } from '../libs/images/wikidata/client.js'
import { transportGet } from '../libs/images/wikidata/http.js'
import { createJsonStore } from '../libs/images/wikidata/state.js'
import {
  assertLocalDatabase,
  cacheDirFor,
} from '../libs/wikidata-facts/args.js'
import type { EntityKind } from '../types/entityFacts.js'
import { applyWithUndo } from './correctEntityFacts.js'

const KINDS: EntityKind[] = [
  'staff',
  'artist',
  'character',
  'studio',
  'magazine',
]
const THEMES_DIR = '.cache/animethemes'

const parse = (argv: string[]) => {
  const args = {
    dry: false,
    awards: false,
    allowRemote: false,
    gapMs: 1_000,
    only: KINDS,
    limit: undefined as number | undefined,
    out: undefined as string | undefined,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--dry') args.dry = true
    else if (arg === '--allow-remote') args.allowRemote = true
    else if (arg === '--awards') args.awards = true
    else if (arg === '--limit') args.limit = Number(argv[++i])
    else if (arg === '--gap-ms') args.gapMs = Number(argv[++i])
    else if (arg === '--out') args.out = argv[++i]
    else if (arg === '--only') {
      args.only = (argv[++i] ?? '').split(',') as EntityKind[]
      if (args.only.some((k) => !KINDS.includes(k)))
        throw new Error('Invalid --only')
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

const readThemes = async (): Promise<ThemesArtist[]> => {
  if (!existsSync(THEMES_DIR)) throw new Error(`Missing ${THEMES_DIR}`)
  const out: ThemesArtist[] = []
  for (const file of (await readdir(THEMES_DIR)).sort()) {
    if (!file.endsWith('.json')) continue
    const page = JSON.parse(await readFile(`${THEMES_DIR}/${file}`, 'utf8'))
    out.push(...page.data.artistPagination.data)
  }
  return out
}

const rowsOf = async <T>(db: Db, query: string): Promise<T[]> =>
  (await db.execute(sql.raw(query))).rows as T[]

const main = async () => {
  const args = parse(process.argv.slice(2))
  assertLocalDatabase(CONFIG.DATABASE_URL, args.allowRemote)
  const target = new URL(CONFIG.DATABASE_URL)
  console.log(`database: ${target.host}${target.pathname}`)
  const { db, closeDb } = await import('../libs/db.js')
  try {
    const client = createSparqlClient({
      http: transportGet,
      store: createJsonStore(cacheDirFor(CONFIG.DATABASE_URL)),
      gapMs: args.gapMs,
      maxAttempts: 5,
      requireBindings: true,
    })
    const started = Date.now()
    const kinds = args.awards
      ? args.only.filter((k) => k === 'staff' || k === 'artist')
      : args.only
    const built = await buildRecords(kinds, {
      client,
      targets: (kind) => loadTargets(db, kind, args.limit),
      themes: await readThemes(),
      themesLinks: await rowsOf<ThemesLink>(
        db,
        `SELECT e.artist_id AS "artistId", e.animethemes_id AS "animethemesId",
          a.mal_id IS NOT NULL AS "hasMalId"
        FROM artist_external_ids e JOIN artist a ON a.id = e.artist_id
        WHERE e.animethemes_id IS NOT NULL
          AND to_jsonb(a)->>'merged_into' IS NULL`
      ),
      held: await rowsOf<Claimed>(
        db,
        `SELECT staff_id AS person, url, site FROM staff_external_link
          WHERE site <> 'Wikipedia'
        UNION ALL SELECT coalesce(a.mal_id, -a.id), l.url, l.site
          FROM artist_external_link l JOIN artist a ON a.id = l.artist_id
          WHERE l.site <> 'Wikipedia'`
      ),
      log: console.log,
    })
    const totals = args.awards
      ? await writeAwards(built, db, args.dry)
      : await writeRecords(built, db, args.dry)
    // What a fill writes is held to the same rules as what it wrote before.
    if (!args.dry && !args.awards)
      await applyWithUndo(db, await planCorrections(db))
    if (args.out)
      await writeFile(
        args.out,
        JSON.stringify({
          records: built.records.map(({ kind, target: t, draft, item }) => ({
            kind,
            id: t.id,
            name: t.name,
            item,
            current: t.current,
            draft,
          })),
          members: built.members,
          links: built.links,
        })
      )
    console.log(args.dry ? 'DRY RUN (nothing written to the DB)' : 'RUN')
    console.log(JSON.stringify({ stats: built.stats, totals }, null, 2))
    console.log(
      `queries: ${JSON.stringify(client.stats)}, seconds: ${Math.round((Date.now() - started) / 1000)}`
    )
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
