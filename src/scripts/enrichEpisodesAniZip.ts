/**
 * Enriches episode metadata (title, synopsis, aired, duration) and episode
 * thumbnails (`episode_media`) from AniZip (`/mappings?mal_id=<N>`).
 *
 * Usage:
 *   bun run enrich:episodes:anizip -- --mal-id 21,52991
 *   bun run enrich:episodes:anizip -- --limit 20 --delay-ms 300
 *   bun run enrich:episodes:anizip -- --mal-id 21 --create-missing --force --dry
 */

import { sql } from 'drizzle-orm'
import { closeDb, db } from '../libs/db.js'
import { enrichAnimeEpisodesFromAniZip } from '../libs/episodes/anizip-enrich.js'

interface CliArgs {
  malIds: number[]
  limit: number
  delayMs: number
  concurrency: number
  createMissing: boolean
  force: boolean
  dry: boolean
}

const parsePositiveInt = (raw: string, flag: string): number => {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid value for ${flag}: "${raw}"`)
  }
  return parsed
}

const parseNonNegativeInt = (raw: string, flag: string): number => {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`Invalid value for ${flag}: "${raw}"`)
  }
  return parsed
}

const parseMalIdList = (raw: string): number[] =>
  raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => parsePositiveInt(part, '--mal-id'))

const parseArgs = (argv: readonly string[]): CliArgs => {
  const malIdSet = new Set<number>()
  let limit = 20
  let delayMs = 300
  let concurrency = 1
  let createMissing = false
  let force = false
  let dry = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === undefined) continue

    if (arg === '--create-missing') {
      createMissing = true
    } else if (arg === '--force') {
      force = true
    } else if (arg === '--dry') {
      dry = true
    } else if (arg === '--mal-id') {
      const next = argv[i + 1]
      if (next === undefined) {
        throw new Error('Missing value after --mal-id')
      }
      for (const id of parseMalIdList(next)) malIdSet.add(id)
      i += 1
    } else if (arg.startsWith('--mal-id=')) {
      for (const id of parseMalIdList(arg.slice('--mal-id='.length))) {
        malIdSet.add(id)
      }
    } else if (arg === '--limit') {
      const next = argv[i + 1]
      if (next === undefined) {
        throw new Error('Missing value after --limit')
      }
      limit = parsePositiveInt(next, '--limit')
      i += 1
    } else if (arg.startsWith('--limit=')) {
      limit = parsePositiveInt(arg.slice('--limit='.length), '--limit')
    } else if (arg === '--delay-ms') {
      const next = argv[i + 1]
      if (next === undefined) {
        throw new Error('Missing value after --delay-ms')
      }
      delayMs = parseNonNegativeInt(next, '--delay-ms')
      i += 1
    } else if (arg.startsWith('--delay-ms=')) {
      delayMs = parseNonNegativeInt(
        arg.slice('--delay-ms='.length),
        '--delay-ms'
      )
    } else if (arg === '--concurrency') {
      const next = argv[i + 1]
      if (next === undefined) {
        throw new Error('Missing value after --concurrency')
      }
      concurrency = parsePositiveInt(next, '--concurrency')
      i += 1
    } else if (arg.startsWith('--concurrency=')) {
      concurrency = parsePositiveInt(
        arg.slice('--concurrency='.length),
        '--concurrency'
      )
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: bun run enrich:episodes:anizip -- [options]',
          '',
          'Options:',
          '  --mal-id <N[,N...]>   Target MAL ID(s), repeatable or comma-separated',
          '  --limit <N>           Max animes to pick when --mal-id is omitted (default: 20)',
          '  --concurrency <N>     Parallel worker count (default: 1)',
          '  --delay-ms <N>        Delay per worker between AniZip requests in ms (default: 300)',
          '  --create-missing      Insert missing episodes from AniZip',
          '  --force               Overwrite existing non-empty title/synopsis/duration',
          '  --dry                 Preview changes without writing to DB',
        ].join('\n')
      )
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  return {
    malIds: Array.from(malIdSet),
    limit,
    delayMs,
    concurrency,
    createMissing,
    force,
    dry,
  }
}

interface TargetAnime {
  malId: number
  title: string | null
}

const selectTargetAnimes = async (args: CliArgs): Promise<TargetAnime[]> => {
  if (args.malIds.length > 0) {
    return args.malIds.map((malId) => ({ malId, title: null }))
  }

  const query = await db.execute(sql`
    SELECT a.mal_id AS "malId", a.title AS "title"
    FROM anime a
    WHERE EXISTS (
      SELECT 1
      FROM episode e
      WHERE e.anime_id = a.mal_id
        AND (
          btrim(e.title) = ''
          OR e.title ~* '^Episode [0-9]+$'
          OR e.synopsis IS NULL
          OR btrim(e.synopsis) = ''
        )
    )
    ORDER BY a.members DESC NULLS LAST, a.mal_id ASC
    LIMIT ${args.limit}
  `)

  return (query.rows as Array<{ malId: number; title: string | null }>).map(
    (row) => ({
      malId: Number(row.malId),
      title: row.title ?? null,
    })
  )
}

const sleep = (ms: number): Promise<void> =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve()

const main = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2))
  const targets = await selectTargetAnimes(args)

  const workerCount = Math.min(args.concurrency, Math.max(1, targets.length))
  console.log(
    `[anizip-enrich] targets=${targets.length} concurrency=${workerCount} createMissing=${args.createMissing} force=${args.force} dry=${args.dry} delayMs=${args.delayMs}`
  )

  const startedAt = Date.now()
  let cursor = 0
  let completed = 0
  let okCount = 0
  let failCount = 0
  let foreignCount = 0
  let totalUpdated = 0
  let totalInserted = 0
  let totalThumbnails = 0

  const runWorker = async (): Promise<void> => {
    while (cursor < targets.length) {
      const idx = cursor
      cursor += 1
      const target = targets[idx]
      if (target === undefined) break

      const result = await enrichAnimeEpisodesFromAniZip(db, target.malId, {
        createMissingEpisodes: args.createMissing,
        forceOverwrite: args.force,
        dryRun: args.dry,
      })

      completed += 1
      const label =
        target.title !== null
          ? `mal_id=${target.malId} (${target.title})`
          : `mal_id=${target.malId}`

      if (result.ok) {
        okCount += 1
        if (result.foreignMapping) foreignCount += 1
        totalUpdated += result.updatedEpisodes
        totalInserted += result.insertedEpisodes
        totalThumbnails += result.insertedThumbnails
        console.log(
          `[${completed}/${targets.length}] ${label}: parsed=${result.totalParsed} updated=${result.updatedEpisodes} inserted=${result.insertedEpisodes} thumbnails=${result.insertedThumbnails}`
        )
      } else {
        failCount += 1
        console.log(
          `[${completed}/${targets.length}] ${label}: FAILED (${result.error ?? 'unknown error'})`
        )
      }

      if (completed % 100 === 0) {
        const elapsedSec = Math.max(1, (Date.now() - startedAt) / 1000)
        const rate = (completed / elapsedSec).toFixed(1)
        console.log(
          `[anizip-enrich] progress=${completed}/${targets.length} rate=${rate}/s ok=${okCount} failed=${failCount} updatedEps=${totalUpdated} thumbs=${totalThumbnails}`
        )
      }

      if (args.delayMs > 0) {
        await sleep(args.delayMs)
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()))

  const totalSec = Math.max(1, (Date.now() - startedAt) / 1000)
  console.log(
    `[anizip-enrich] summary: ok=${okCount} failed=${failCount} foreignMapping=${foreignCount} updatedEpisodes=${totalUpdated} insertedEpisodes=${totalInserted} insertedThumbnails=${totalThumbnails} elapsed=${totalSec.toFixed(1)}s rate=${(completed / totalSec).toFixed(1)}/s${args.dry ? ' (dry-run)' : ''}`
  )
}

main()
  .catch((error) => {
    console.error('[anizip-enrich] fatal:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await closeDb()
  })
