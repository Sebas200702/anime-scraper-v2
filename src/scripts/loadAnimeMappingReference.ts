/**
 * Carga `ingest.anime_mapping_reference` (MAL id → kitsu / anilist / tvdb) desde
 * fuentes **keyed por MAL id**, nunca por búsqueda de título:
 *
 *   1. dump `anime-offline-database` (manami; release `-minified.json`),
 *   2. cruce inverso de Kitsu para los MAL ids propios sin kitsu en el dump
 *      (`/mappings?filter[externalSite]=myanimelist/anime&filter[externalId]=…`),
 *   3. `tvdb_id` solo vía mappings `thetvdb/series` de Kitsu del kitsu id
 *      verificado (barrido de la tabla de mappings, ~260 requests).
 *
 * Idempotente (upsert). Kitsu no es MAL: sin proxies, ≤ 3 req/s.
 *
 * Uso:
 *   bun run mapping:load-reference                  → carga completa
 *   bun run mapping:load-reference -- --dry         → cuenta, sin escribir
 *   bun run mapping:load-reference -- --limit 200   → tope de MAL ids a Kitsu
 *   bun run mapping:load-reference -- --skip-tvdb   → sin barrido de TVDB
 *   bun run mapping:load-reference -- --file x.json → dump local (sin descarga)
 *   bun run mapping:load-reference -- --refresh     → re-descarga el dump
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { closeDb } from '../libs/db.js'
import { parseDumpReference } from '../libs/mappingReference/dump.js'
import {
  parseKitsuReverse,
  parseKitsuTvdbSweep,
} from '../libs/mappingReference/kitsu.js'
import { type LoadDeps, runLoad } from '../libs/mappingReference/load.js'
import { mappingReferenceRepository as repo } from '../repositories/mappingReference.js'
import {
  kitsuReverseMappings,
  kitsuTvdbSweepPage,
} from '../services/mapping.js'
import { createRateLimiter } from '../utils/rateLimit.js'

const DUMP_URL =
  'https://github.com/manami-project/anime-offline-database/releases/latest/download/anime-offline-database-minified.json'
const CACHE_FILE = '.cache/anime-offline-database-minified.json'

const args = process.argv.slice(2)
const flag = (name: string) => args.includes(`--${name}`)
const value = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`)
  return i > -1 ? args[i + 1] : undefined
}

const loadDump = async (): Promise<unknown> => {
  const file = value('file') ?? CACHE_FILE
  if (value('file') || (existsSync(file) && !flag('refresh'))) {
    console.log(`↻ dump desde ${file}`)
    return JSON.parse(await readFile(file, 'utf8'))
  }
  console.log(`⬇ descargando ${DUMP_URL}`)
  const response = await fetch(DUMP_URL, { redirect: 'follow' })
  if (!response.ok) throw new Error(`dump HTTP ${response.status}`)
  const text = await response.text()
  await mkdir('.cache', { recursive: true })
  await writeFile(CACHE_FILE, text)
  return JSON.parse(text)
}

// ≤ 3 req/s agregados contra Kitsu.
const limiter = createRateLimiter(3, 150)

const deps: LoadDeps = {
  ensureTable: () => repo.ensureTable(),
  upsert: (rows) => repo.upsert(rows),
  listAnimeMalIds: () => repo.listAnimeMalIds(),
  reverseBatch: async (malIds) => {
    await limiter()
    return parseKitsuReverse(await kitsuReverseMappings(malIds))
  },
  tvdbSweep: async () => {
    const byKitsu = new Map<number, number>()
    let total = Number.POSITIVE_INFINITY
    for (let offset = 0; offset < total; offset += 20) {
      await limiter()
      const page = parseKitsuTvdbSweep(await kitsuTvdbSweepPage(offset))
      total = page.count
      for (const { kitsuId, tvdbId } of page.rows) {
        if (!byKitsu.has(kitsuId)) byKitsu.set(kitsuId, tvdbId)
      }
      if ((offset / 20 + 1) % 50 === 0)
        console.log(`  … tvdb ${offset}/${total}`)
    }
    return byKitsu
  },
}

const main = async () => {
  const limitArg = value('limit')
  const dump = parseDumpReference((await loadDump()) as never)
  console.log(
    `dump: ${dump.rows.length} filas (${dump.duplicates} MAL ids repetidos, ${dump.skipped} sin MAL anime)`
  )
  const counts = await runLoad(deps, {
    dry: flag('dry'),
    dumpRows: dump.rows,
    limit: limitArg ? Number(limitArg) : undefined,
    skipTvdb: flag('skip-tvdb'),
    onProgress: console.log,
  })
  console.log(
    `\n${flag('dry') ? '(dry: nada escrito) ' : ''}✅ ` +
      `${counts.fromDump} del dump · ${counts.fromKitsuApi} de la API de Kitsu ` +
      `(${counts.uncovered} MAL ids propios sin kitsu en el dump) · ` +
      `con kitsu ${counts.withKitsu} · con tvdb ${counts.withTvdb} · con anilist ${counts.withAnilist}`
  )
  await closeDb()
}

await main()
process.exit(0)
