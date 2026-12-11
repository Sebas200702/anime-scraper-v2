/**
 * MAL picture galleries -> alternative and missing images (image-coverage S2/T6).
 *
 *   anime      /anime/{id}/_/pics          -> anime_media poster (source mal)
 *   characters /character/{id}/_/pictures  -> character_media (Main/Supporting
 *                                             first; the rest with --all-characters)
 *   people     /people/{id}/_/pictures     -> staff_media (credited / voice staff)
 *
 * MAL is only reached through the proxy pool (never directly, never Jikan):
 * up to --per-proxy (3) requests in flight per proxy, starts >= --gap-ms (1 s) apart, 429/403 retire the proxy, a long ban streak
 * stops the run. Pages are cached under `.cache/images/mal-galleries/` (404s as
 * markers), so reruns resume for free. `404-report.json` lists the ids MAL
 * answers 404 for; those entities are never touched.
 *
 * Usage:
 *   bun src/scripts/images/malGalleries.ts --entity anime|characters|people|all
 *     [--dry] [--limit N] [--concurrency N] [--per-proxy N] [--gap-ms N]
 *     [--all-characters]
 */
import { readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { proxyManager } from '../../core/proxyManager.js'
import { closeDb } from '../../libs/db.js'
import { parseGalleryArgs } from '../../libs/images/malGalleries/args.js'
import {
  type FetchDeps,
  fetchGalleryPage,
} from '../../libs/images/malGalleries/client.js'
import {
  CACHE_DIR,
  type GalleryKind,
} from '../../libs/images/malGalleries/constants.js'
import { insertGallery } from '../../libs/images/malGalleries/insert.js'
import { ProxyPacer } from '../../libs/images/malGalleries/pacer.js'
import { type KindStats, runKind } from '../../libs/images/malGalleries/run.js'
import { loadTargets } from '../../libs/images/malGalleries/targets.js'
import { send } from '../../libs/transport.js'

const BAN_STREAK_STOP = 100
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
}

const assertLocalDatabase = () => {
  const url = process.env.DATABASE_URL ?? ''
  const host = url.match(/@([^:/?]+)/)?.[1] ?? ''
  if (!['127.0.0.1', 'localhost', '::1'].includes(host))
    throw new Error('DATABASE_URL is not local: refusing to write')
}

const knownNotFound = async (kind: GalleryKind): Promise<Set<number>> => {
  const files = await readdir(join(CACHE_DIR, kind)).catch(() => [])
  return new Set(
    files.filter((f) => f.endsWith('.404')).map((f) => Number.parseInt(f, 10))
  )
}

const writeNotFoundReport = async () => {
  const report: Record<string, number[]> = {}
  for (const kind of ['anime', 'character', 'people'] as const)
    report[kind] = [...(await knownNotFound(kind))].sort((a, b) => a - b)
  await writeFile(
    join(CACHE_DIR, '404-report.json'),
    JSON.stringify(report, null, 2)
  )
  return report
}

const line = (s: KindStats) =>
  `${s.kind}: targets=${s.targets} fetched=${s.pagesFetched} cached=${s.cacheHits} 404=${s.notFound} failed=${s.failed} images=${s.imagesFound} new=${s.wouldInsert} inserted=${s.inserted} placeholders=${s.placeholderSkipped}${s.aborted ? ' ABORTED' : ''}`

const main = async () => {
  const args = parseGalleryArgs(process.argv.slice(2))
  if (!args.dry) assertLocalDatabase()

  proxyManager.init()
  const urls = proxyManager.proxies.map((p) => p.url)
  if (urls.length === 0) throw new Error('No proxies: MAL is proxy-only here')
  const pacer = new ProxyPacer(urls, {
    gapMs: args.gapMs,
    perProxy: args.perProxy,
  })
  const workers = args.concurrency ?? urls.length * args.perProxy

  const deps: FetchDeps = {
    pacer,
    cacheDir: CACHE_DIR,
    send: async ({ url, proxy }) => {
      const res = await send({
        url,
        method: 'GET',
        headers: HEADERS,
        proxy,
        headersTimeoutMs: 10_000,
        bodyTimeoutMs: 12_000,
        signal: AbortSignal.timeout(15_000),
      })
      return {
        status: res.status,
        text: res.text,
        location: res.headers.get('location'),
      }
    },
  }

  const started = Date.now()
  const all: KindStats[] = []
  for (const kind of args.kinds) {
    const skip = await knownNotFound(kind)
    const targets = (await loadTargets(kind, args.allCharacters)).filter(
      (id) => !skip.has(id)
    )
    const ids = args.limit ? targets.slice(0, args.limit) : targets
    console.log(
      `${kind}: ${ids.length} targets (${skip.size} known 404 skipped)${args.dry ? ' [dry]' : ''}`
    )

    const stats = await runKind(kind, ids, {
      concurrency: workers,
      dry: args.dry,
      fetchPage: (k, id) => fetchGalleryPage(k, id, deps),
      insert: (k, id, images, dry) => insertGallery(k, id, images, dry),
      shouldAbort: () => {
        const { banStreak } = pacer.stats()
        return banStreak >= BAN_STREAK_STOP
      },
      onProgress: (s) => console.log(`  ${line(s)}`),
    })
    all.push(stats)
    console.log(line(stats))
    if (stats.aborted) {
      console.error('Stopped: ban streak reached; MAL is throttling the pool')
      break
    }
  }

  const report = await writeNotFoundReport()
  const seconds = (Date.now() - started) / 1000
  const pages = all.reduce((n, s) => n + s.pagesFetched, 0)
  console.log(
    `done in ${seconds.toFixed(0)}s, ${pages} network pages (${(pages / Math.max(seconds, 1)).toFixed(1)}/s); proxies ${JSON.stringify(pacer.stats())}`
  )
  console.log(
    `404 report: ${CACHE_DIR}/404-report.json (anime ${report.anime?.length}, character ${report.character?.length}, people ${report.people?.length})`
  )
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => closeDb())
