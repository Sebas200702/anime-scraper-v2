/**
 * Backfill de imágenes desde Kitsu (`https://kitsu.app/api/edge`): pósters y
 * banners de anime, portadas y banners de manga (por mapping MAL), fotos de
 * staff (por mapping MAL) y fotos alternativas de personajes.
 *
 * Reanudable (respuestas crudas en `.cache/images/kitsu/`), nunca pisa ni
 * borra, y solo guarda imágenes reales (regla de URL S1 + bytes de Kitsu).
 *
 * Uso: bun src/scripts/images/kitsu.ts --entity anime|manga|people|characters|all
 *        [--dry] [--limit N] [--concurrency N] [--max-pages N]
 */
import { proxyManager } from '../../core/proxyManager.js'
import { closeDb } from '../../libs/db.js'
import { createDiskCache } from '../../libs/images/kitsu/cache.js'
import { createKitsuClient } from '../../libs/images/kitsu/client.js'
import { ProxyPool, fromProxyManager } from '../../libs/images/kitsu/pool.js'
import { runEntity } from '../../libs/images/kitsu/runner.js'
import { drySink, liveSink } from '../../libs/images/kitsu/sink.js'
import { coverage } from '../../libs/images/kitsu/targets.js'
import {
  type KitsuEntity,
  type KitsuStats,
  emptyStats,
} from '../../libs/images/kitsu/types.js'

const ENTITIES: KitsuEntity[] = ['anime', 'manga', 'people', 'characters']

export interface KitsuArgs {
  entities: KitsuEntity[]
  dry: boolean
  limit?: number
  /** Por defecto, el tamaño del pool: un worker por proxy. */
  concurrency?: number
  maxPages?: number
}

const numberArg = (argv: string[], name: string): number | undefined => {
  const i = argv.indexOf(name)
  const n = i >= 0 ? Number(argv[i + 1]) : Number.NaN
  return Number.isInteger(n) && n > 0 ? n : undefined
}

export const parseArgs = (argv: string[]): KitsuArgs => {
  const i = argv.indexOf('--entity')
  const value = i >= 0 ? argv[i + 1] : 'all'
  if (value !== 'all' && !ENTITIES.includes(value as KitsuEntity))
    throw new Error(`--entity inválido: ${value}`)
  return {
    entities: value === 'all' ? ENTITIES : [value as KitsuEntity],
    dry: argv.includes('--dry'),
    limit: numberArg(argv, '--limit'),
    concurrency: numberArg(argv, '--concurrency'),
    maxPages: numberArg(argv, '--max-pages'),
  }
}

const assertLocalDb = (url: string) => {
  const host = new URL(url).hostname
  if (!['127.0.0.1', 'localhost', '::1'].includes(host))
    throw new Error(`DATABASE_URL no es local (${host}): se aborta`)
}

const report = (entity: KitsuEntity, stats: KitsuStats, dry: boolean) => {
  console.log(
    `[${entity}] found=${stats.found} inserted=${stats.inserted}${dry ? ' (dry: no escribe)' : ''} ` +
      `placeholder(hash)=${stats.placeholderByHash} placeholder(url)=${stats.placeholderByUrl} ` +
      `unverified=${stats.unverified} mappedIdsFilled=${stats.mappedIdsFilled} ` +
      `requests=${stats.requests} cacheHits=${stats.cacheHits} errors=${stats.errors}`
  )
}

const main = async () => {
  const args = parseArgs(process.argv.slice(2))
  const { CONFIG } = await import('../../config/config.js')
  assertLocalDb(CONFIG.DATABASE_URL)

  proxyManager.init()
  const urls = proxyManager.proxies.map((p) => p.url)
  if (urls.length === 0)
    throw new Error('kitsu: sin proxies; nunca se sale directo, se aborta')
  const pool = new ProxyPool(fromProxyManager(proxyManager))
  const concurrency = args.concurrency ?? urls.length
  const cache = createDiskCache()
  const sink = args.dry ? drySink : liveSink

  console.log(`kitsu: ${urls.length} proxies, concurrency=${concurrency}`)
  console.log('antes:', JSON.stringify(await coverage()))
  for (const entity of args.entities) {
    const stats = emptyStats()
    const client = createKitsuClient({ pool, cache, stats })
    const started = Date.now()
    await runEntity(
      entity,
      { client, sink, stats },
      {
        limit: args.limit,
        concurrency,
        maxCharacterPages: args.maxPages,
        onProgress: (e, done, total) => {
          if (done % 50 === 0 || done === total)
            console.log(`  ${e} ${done}/${total}`)
        },
      }
    )
    report(entity, stats, args.dry)
    const seconds = (Date.now() - started) / 1000
    console.log(
      `  ${seconds.toFixed(1)}s, ${Math.round((stats.requests * 60) / Math.max(seconds, 0.001))} req/min, proxies retirados=${pool.retiredCount}`
    )
  }
  console.log('después:', JSON.stringify(await coverage()))
  await closeDb()
  process.exit(0)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
