/**
 * Audit (and optionally clean) TMDB art that belongs to live-action titles.
 *
 * Usage: bun src/scripts/images/tmdbLiveActionAudit.ts [--apply] [--limit N]
 *   [--concurrency N] [--mal-id 1,2] [--refresh]
 *
 * Default is a dry run: it lists every anime with TMDB media whose TMDB entry
 * has no Animation genre (id 16) and writes `report.json`. `--apply` then, per
 * batch and in one transaction, deletes their TMDB rows (`anime_media` and
 * `episode_media`, source 'tmdb'), nulls `anime_external_ids.tmdb_id` and marks
 * their `tmdb_images_hydration` tasks `skipped` (payload `tmdbId` removed so a
 * re-arm cannot re-hydrate). Anime with empty genres, an unknown TMDB id or a
 * failed lookup are only reported. Needs `TMDB_API_KEY`. Verdicts are cached in
 * `.cache/images/tmdb-live-action` so a rerun only asks TMDB for new ids.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { fetcher } from '../../libs/fetcher.js'
import {
  type JsonStore,
  createJsonStore,
} from '../../libs/images/anizip/state.js'
import {
  type TmdbGenre,
  type TmdbGenreVerdict,
  classifyTmdbGenres,
  resolveTmdbId,
} from '../../libs/images/tmdb/liveAction.js'
import { TMDB_BASE, tmdbApiKey } from '../../services/tmdb.js'

const CACHE_DIR = '.cache/images/tmdb-live-action'
const BATCH_SIZE = 100
const SKIP_REASON = 'tmdb:not-animation'

export interface AuditArgs {
  apply: boolean
  refresh: boolean
  limit: number
  concurrency: number
  malIds: number[]
}

export const parseAuditArgs = (argv: readonly string[]): AuditArgs => {
  const args: AuditArgs = {
    apply: false,
    refresh: false,
    limit: Number.POSITIVE_INFINITY,
    concurrency: 8,
    malIds: [],
  }
  const int = (raw: string | undefined, flag: string) => {
    const n = Number(raw)
    if (!Number.isInteger(n) || n < 1) throw new Error(`Invalid ${flag}`)
    return n
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--apply') args.apply = true
    else if (arg === '--refresh') args.refresh = true
    else if (arg === '--limit') args.limit = int(argv[++i], arg)
    else if (arg === '--concurrency') args.concurrency = int(argv[++i], arg)
    else if (arg === '--mal-id')
      args.malIds = (argv[++i] ?? '')
        .split(',')
        .filter(Boolean)
        .map((value) => int(value, arg))
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return args
}

interface AnimeRow {
  animeId: number
  title: string
  externalTmdbId: number | null
  taskTmdbId: number | null
  animeRows: number
  episodeRows: number
}

interface TmdbVerdict {
  verdict: TmdbGenreVerdict | 'not-found'
  mediaType: 'tv' | 'movie' | null
  name: string | null
  genres: string[]
}

/** Details of the id as a show, then as a movie (same order as the pipeline). */
const fetchVerdict = async (tmdbId: number): Promise<TmdbVerdict> => {
  for (const mediaType of ['tv', 'movie'] as const) {
    try {
      const details = await fetcher<{
        id?: number
        name?: string
        title?: string
        genres?: TmdbGenre[]
        status_message?: string
      }>({
        url: `${TMDB_BASE}/${mediaType}/${tmdbId}?api_key=${encodeURIComponent(tmdbApiKey())}&language=en-US`,
        method: 'GET',
        headers: { Accept: 'application/json' },
      })
      if (!details?.id || details.status_message) continue
      return {
        verdict: classifyTmdbGenres(details.genres),
        mediaType,
        name: details.name ?? details.title ?? null,
        genres: (details.genres ?? []).map(
          (genre) => genre.name ?? `${genre.id}`
        ),
      }
    } catch (error) {
      if (!(error instanceof Error) || !/404/.test(error.message)) throw error
    }
  }
  return { verdict: 'not-found', mediaType: null, name: null, genres: [] }
}

const COLLECT_SQL = (only: string | null) => sql`
  WITH media AS (
    SELECT anime_id, count(*)::int AS anime_rows, 0 AS episode_rows
      FROM anime_media WHERE source = 'tmdb' GROUP BY anime_id
    UNION ALL
    SELECT e.anime_id, 0, count(*)::int
      FROM episode_media em JOIN episode e ON e.id = em.episode_id
      WHERE em.source = 'tmdb' GROUP BY e.anime_id
  )
  SELECT m.anime_id AS "animeId", a.title,
    x.tmdb_id AS "externalTmdbId",
    (SELECT (t.payload->>'tmdbId')::int FROM ingest.task t
      WHERE t.source = 'tmdb' AND t.task_type = 'tmdb_images_hydration'
        AND t.payload->>'animeId' = m.anime_id::text
      ORDER BY t.updated_at DESC LIMIT 1) AS "taskTmdbId",
    sum(m.anime_rows)::int AS "animeRows",
    sum(m.episode_rows)::int AS "episodeRows"
  FROM media m
  JOIN anime a ON a.mal_id = m.anime_id
  LEFT JOIN anime_external_ids x ON x.anime_id = m.anime_id
  ${only ? sql`WHERE m.anime_id IN (${sql.raw(only)})` : sql``}
  GROUP BY m.anime_id, a.title, x.tmdb_id
  ORDER BY m.anime_id`

const loadVerdicts = async (
  store: JsonStore,
  ids: number[],
  args: AuditArgs
): Promise<Map<number, TmdbVerdict>> => {
  const cached = args.refresh
    ? {}
    : ((await store.get<Record<string, TmdbVerdict>>('verdicts')) ?? {})
  const verdicts = new Map<number, TmdbVerdict>(
    Object.entries(cached).map(([id, verdict]) => [Number(id), verdict])
  )
  const queue = ids.filter((id) => !verdicts.has(id))
  const save = () =>
    store.set('verdicts', Object.fromEntries(verdicts.entries()))
  let failed = 0
  const worker = async () => {
    for (;;) {
      const id = queue.shift()
      if (id === undefined) return
      try {
        verdicts.set(id, await fetchVerdict(id))
        if (verdicts.size % 200 === 0) await save()
      } catch (error) {
        failed++
        console.warn(
          `TMDB ${id}: ${error instanceof Error ? error.message : error}`
        )
      }
    }
  }
  await Promise.all(Array.from({ length: args.concurrency }, worker))
  await save()
  if (failed > 0) console.warn(`${failed} lookups failed (reported unknown)`)
  return verdicts
}

const idList = (ids: number[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )

const main = async () => {
  const args = parseAuditArgs(process.argv.slice(2))
  if (!tmdbApiKey()) {
    console.error('TMDB_API_KEY is not set; nothing to audit.')
    process.exitCode = 1
    return
  }
  const { db, closeDb } = await import('../../libs/db.js')
  try {
    const only = args.malIds.length > 0 ? args.malIds.join(', ') : null
    const rows = (await db.execute(COLLECT_SQL(only)))
      .rows as unknown as AnimeRow[]
    const noTmdbId = rows.filter(
      (row) => resolveTmdbId(row.externalTmdbId, row.taskTmdbId) === null
    )
    const withId = rows
      .filter((row) => resolveTmdbId(row.externalTmdbId, row.taskTmdbId))
      .slice(0, args.limit)
    const tmdbIds = [
      ...new Set(
        withId.map(
          (row) => resolveTmdbId(row.externalTmdbId, row.taskTmdbId) as number
        )
      ),
    ]
    const verdicts = await loadVerdicts(
      createJsonStore(CACHE_DIR),
      tmdbIds,
      args
    )

    const entries = withId.map((row) => {
      const tmdbId = resolveTmdbId(row.externalTmdbId, row.taskTmdbId) as number
      const verdict = verdicts.get(tmdbId)
      return {
        malId: row.animeId,
        title: row.title,
        tmdbId,
        tmdbName: verdict?.name ?? null,
        mediaType: verdict?.mediaType ?? null,
        genres: verdict?.genres ?? [],
        verdict: verdict?.verdict ?? 'lookup-failed',
        animeRows: row.animeRows,
        episodeRows: row.episodeRows,
      }
    })
    const liveAction = entries.filter(
      (entry) => entry.verdict === 'live-action'
    )
    const count = (verdict: string) =>
      entries.filter((entry) => entry.verdict === verdict).length
    const summary = {
      anime: rows.length,
      withoutTmdbId: noTmdbId.length,
      animated: count('animated'),
      liveAction: liveAction.length,
      unknownGenres: count('unknown'),
      notFound: count('not-found'),
      lookupFailed: count('lookup-failed'),
      rowsToDelete: liveAction.reduce(
        (total, entry) => total + entry.animeRows + entry.episodeRows,
        0
      ),
    }
    const report = {
      summary,
      liveAction,
      unresolved: entries.filter(
        (entry) => !['animated', 'live-action'].includes(entry.verdict)
      ),
      withoutTmdbId: noTmdbId.map((row) => ({
        malId: row.animeId,
        title: row.title,
        animeRows: row.animeRows,
        episodeRows: row.episodeRows,
      })),
    }
    await mkdir(CACHE_DIR, { recursive: true })
    await writeFile(
      join(CACHE_DIR, 'report.json'),
      JSON.stringify(report, null, 2)
    )

    console.log(args.apply ? 'APPLY' : 'DRY RUN (nothing written to the DB)')
    console.log(JSON.stringify(summary, null, 2))
    for (const entry of liveAction)
      console.log(
        `${entry.malId}\t${entry.title}\ttmdb ${entry.tmdbId} ${entry.tmdbName} [${entry.genres.join(', ')}]\t-${entry.animeRows + entry.episodeRows} rows`
      )
    console.log(`report: ${join(CACHE_DIR, 'report.json')}`)
    if (!args.apply) return

    const totals = { animeMedia: 0, episodeMedia: 0, externalIds: 0, tasks: 0 }
    const animeIds = liveAction.map((entry) => entry.malId)
    for (let i = 0; i < animeIds.length; i += BATCH_SIZE) {
      const ids = idList(animeIds.slice(i, i + BATCH_SIZE))
      await db.transaction(async (tx) => {
        const animeMedia = await tx.execute(sql`
          DELETE FROM anime_media
          WHERE source = 'tmdb' AND anime_id IN (${ids})`)
        const episodeMedia = await tx.execute(sql`
          DELETE FROM episode_media em USING episode e
          WHERE em.episode_id = e.id AND em.source = 'tmdb'
            AND e.anime_id IN (${ids})`)
        const externalIds = await tx.execute(sql`
          UPDATE anime_external_ids SET tmdb_id = NULL
          WHERE tmdb_id IS NOT NULL AND anime_id IN (${ids})`)
        const tasks = await tx.execute(sql`
          UPDATE ingest.task
          SET status = 'skipped', skip_reason = ${SKIP_REASON},
              payload = payload - 'tmdbId', leased_until = NULL,
              updated_at = now()
          WHERE source = 'tmdb' AND task_type = 'tmdb_images_hydration'
            AND payload->>'animeId' IN (${sql.join(
              animeIds.slice(i, i + BATCH_SIZE).map((id) => sql`${String(id)}`),
              sql`, `
            )})`)
        totals.animeMedia += animeMedia.rowCount ?? 0
        totals.episodeMedia += episodeMedia.rowCount ?? 0
        totals.externalIds += externalIds.rowCount ?? 0
        totals.tasks += tasks.rowCount ?? 0
      })
    }
    console.log('changed:', JSON.stringify(totals))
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
