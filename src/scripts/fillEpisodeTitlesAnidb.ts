import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { type SQL, sql } from 'drizzle-orm'
import { applyEpisodeFills } from '../libs/anidb/apply.js'
import { createAnidbCache } from '../libs/anidb/cache.js'
import { buildMalToAnidbMap } from '../libs/anidb/dump.js'
import { parseAnidbEpisodes } from '../libs/anidb/parse.js'
import {
  createAnidbSource,
  defaultFetchResponse,
} from '../libs/anidb/source.js'
import { PLACEHOLDER_TITLE_PATTERN } from '../libs/mal/episodeList.js'

/**
 * Episode titles from the AniDB HTTP API (see docs/ANIDB-EPISODE-TITLES.md).
 * Requires a registered client (`ANIDB_CLIENT`, `ANIDB_CLIENTVER`). One
 * request per 2.5 s, strictly sequential, every response cached on disk.
 * Fill-only: placeholder/empty titles of existing rows, never inserts.
 *
 *   bun src/scripts/fillEpisodeTitlesAnidb.ts [--mal-id 1,2] [--limit N]
 *     [--dry] [--from-cache-only]
 */

const DUMP_FILE = '.cache/anime-offline-database-minified.json'

export interface AnidbArgs {
  malIds: number[] | undefined
  limit: number | undefined
  dry: boolean
  fromCacheOnly: boolean
}

const readValue = (argv: string[], name: string): string | undefined => {
  const eq = argv.find((arg) => arg.startsWith(`${name}=`))
  if (eq) return eq.slice(name.length + 1)
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

const parseIds = (raw: string | undefined, flag: string, list: boolean) => {
  if (raw === undefined) return undefined
  const values = raw.split(list ? ',' : '\u0000').map(Number)
  if (values.some((v) => !Number.isInteger(v) || v <= 0))
    throw new Error(`${flag} inválido: ${raw}`)
  return values
}

export const parseAnidbArgs = (argv: string[]): AnidbArgs => ({
  malIds: parseIds(readValue(argv, '--mal-id'), '--mal-id', true),
  limit: parseIds(readValue(argv, '--limit'), '--limit', false)?.[0],
  dry: argv.includes('--dry'),
  fromCacheOnly: argv.includes('--from-cache-only'),
})

/** Anime with at least one placeholder/empty episode title, most popular first. */
export const buildAnidbTargetsSql = (malIds?: number[]): SQL => {
  const only = malIds?.length
    ? sql` AND a.mal_id IN (${sql.join(
        malIds.map((id) => sql`${id}`),
        sql`, `
      )})`
    : sql``
  return sql`
    SELECT a.mal_id FROM anime a
    WHERE EXISTS (SELECT 1 FROM episode e WHERE e.anime_id = a.mal_id
                  AND btrim(e.title) ~* ${PLACEHOLDER_TITLE_PATTERN})${only}
    ORDER BY a.members DESC NULLS LAST, a.mal_id`
}

export const readAnidbEnv = (env: Record<string, string | undefined>) => {
  const client = env.ANIDB_CLIENT?.trim()
  const clientver = env.ANIDB_CLIENTVER?.trim()
  if (!client || !clientver)
    throw new Error(
      'ANIDB_CLIENT y ANIDB_CLIENTVER son obligatorios (registra un cliente en https://anidb.net/software/add). Ver docs/ANIDB-EPISODE-TITLES.md'
    )
  return { client, clientver }
}

const main = async () => {
  const args = parseAnidbArgs(process.argv.slice(2))
  const { client, clientver } = readAnidbEnv(process.env)
  if (!existsSync(DUMP_FILE))
    throw new Error(
      `${DUMP_FILE} no existe: ejecuta antes bun src/scripts/loadAnimeMappingReference.ts`
    )
  const malToAnidb = buildMalToAnidbMap(
    JSON.parse(await readFile(DUMP_FILE, 'utf8'))
  )
  const { db, closeDb } = await import('../libs/db.js')
  try {
    const { rows } = await db.execute(buildAnidbTargetsSql(args.malIds))
    let targets = rows
      .map((r) => Number((r as { mal_id: number }).mal_id))
      .filter((malId) => malToAnidb.has(malId))
    if (args.limit) targets = targets.slice(0, args.limit)
    console.log(
      `${args.dry ? 'DRY ' : ''}${targets.length} targets with AniDB id`
    )

    const source = createAnidbSource({
      client,
      clientver,
      cache: createAnidbCache(),
      fetchResponse: defaultFetchResponse,
      fromCacheOnly: args.fromCacheOnly,
    })
    let animeWithTitles = 0
    let parsed = 0
    let written = 0
    for (const malId of targets) {
      const xml = await source.get(malToAnidb.get(malId) as number)
      if (source.stopReason) break
      if (!xml) continue
      const fills = parseAnidbEpisodes(xml).map((e) => ({
        animeId: malId,
        number: e.number,
        title: e.title,
        aired: null,
      }))
      if (fills.length === 0) continue
      animeWithTitles++
      parsed += fills.length
      if (!args.dry)
        written += await applyEpisodeFills((q) => db.execute(q), fills)
    }
    if (source.stopReason) console.error(`STOPPED: ${source.stopReason}`)
    console.log(
      `done: requested ${source.stats.requested}, cached ${source.stats.cached}, anime with titles ${animeWithTitles}, titles parsed ${parsed}, rows written ${written}${args.dry ? ' (dry: not written)' : ''}`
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
