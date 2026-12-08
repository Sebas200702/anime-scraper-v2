/**
 * Seeds `miruro_episode` + `miruro_episode_subtitle` from Miruro watch pages
 * (T11, S3/S5).
 *
 * Flow: watch URLs minted as `/watch/{token}/{slug}?ep={n}&audio={sub|dub}`
 * via the sidecar `POST /fetch` → `parseMiruroWatch` →
 * `buildMiruroEpisodeRows` → idempotent upserts into the staging tables.
 * Episode numbers come from `miruro_title` counts (S3 rule: sub while
 * `n <= subCount`, dub while `n <= dubCount`) bounded by `--max-episodes`,
 * and every page's OWN `sourcesData.episodeNumber` rules what is staged —
 * the seed cross-checks the requested `ep` against the parsed one
 * (`ep_mismatch` failure, never a silent mismatch, never an invented
 * number).
 *
 * Modes:
 * - targets (default): `--limit N` titles from `miruro_title`; per title,
 *   episode targets enumerated from the stored counts.
 * - single: `--token T --slug S --ep N [--audio sub|dub]` — one watch URL.
 *
 * Never silent: every fetch/parse/build/check/upsert failure and every
 * dropped duplicate variant lands in the typed report
 * `· [stage/code] label: message`. Pacing of 2 s between fetches respects
 * the upstream (S7).
 *
 * Usage: bun src/scripts/miruroEpisodeSeed.ts [--limit 30] [--max-episodes 20]
 *                     [--token T --slug S --ep N] [--audio sub|dub]
 *                     [--dry] [--sidecar-url http://127.0.0.1:8099]
 */
import { db } from '../libs/db.js'
import { FetchError, fetcher } from '../libs/fetcher.js'
import {
  upsertMiruroEpisode,
  upsertMiruroEpisodeSubtitle,
} from '../libs/miruro/miruro-episode-store.js'
import { MiruroParseError } from '../libs/miruro/miruro-error.js'
import type {
  MiruroEpisodeInsert,
  MiruroEpisodeSubtitleInsert,
  MiruroWatchAudio,
} from '../libs/miruro/miruro-types.js'
import {
  buildMiruroEpisodeRows,
  parseMiruroWatch,
} from '../libs/miruro/miruro-watch.js'
import { miruroTitle } from '../schemas/miruro.js'
import type { MiruroTitle } from '../schemas/miruro.js'

const MIRURO_ORIGIN = 'https://miruro.tv'
/** Pacing between watch fetches (be respectful with the upstream, S7). */
const PACE_MS = 2000
/** Watch pages are large (~900 KB) through the sidecar. */
const FETCH_TIMEOUT_MS = 30_000
/** Safety valve: episodes fetched per title and audio in targets mode. */
const DEFAULT_MAX_EPISODES = 20

export type SeedStage =
  | 'target'
  | 'fetch'
  | 'parse'
  | 'build'
  | 'check'
  | 'upsert'

export interface SeedFailure {
  readonly stage: SeedStage
  readonly label: string
  readonly code: string
  readonly message: string
}

export interface SeedArgs {
  readonly mode: 'targets' | 'single'
  readonly limit: number
  readonly maxEpisodes: number
  readonly dry: boolean
  readonly sidecarUrl: string
  readonly token?: string
  readonly slug?: string
  readonly ep?: number
  readonly audio: MiruroWatchAudio
}

/** One watch fetch: an absolute episode number plus the audio to request. */
export interface EpisodeTarget {
  readonly ep: number
  readonly audio: MiruroWatchAudio
}

export const parseEpisodeSeedArgs = (argv: readonly string[]): SeedArgs => {
  const flagValue = (flag: string): string | undefined => {
    const index = argv.indexOf(flag)
    return index === -1 ? undefined : argv[index + 1]
  }
  const hasFlag = (flag: string): boolean => argv.includes(flag)

  const limitArg = flagValue('--limit') ?? '30'
  const limit = Number(limitArg)
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(`--limit must be an integer > 0 (got: ${limitArg})`)
  }

  const maxEpisodesArg =
    flagValue('--max-episodes') ?? String(DEFAULT_MAX_EPISODES)
  const maxEpisodes = Number(maxEpisodesArg)
  if (!Number.isInteger(maxEpisodes) || maxEpisodes < 0) {
    throw new Error(
      `--max-episodes must be an integer >= 0, 0 = unlimited (got: ${maxEpisodesArg})`
    )
  }

  const audioArg = flagValue('--audio') ?? 'sub'
  if (audioArg !== 'sub' && audioArg !== 'dub') {
    throw new Error(`--audio must be sub|dub (got: ${audioArg})`)
  }

  const token = flagValue('--token')
  const slug = flagValue('--slug')
  const epArg = flagValue('--ep')
  const singleRequested =
    token !== undefined || slug !== undefined || epArg !== undefined
  let ep: number | undefined
  if (epArg !== undefined) {
    ep = Number(epArg)
    if (!Number.isInteger(ep) || ep <= 0) {
      throw new Error(`--ep must be an integer > 0 (got: ${epArg})`)
    }
  }
  if (singleRequested) {
    if (limitArg !== '30' && hasFlag('--limit')) {
      throw new Error(
        '--limit and --token/--slug/--ep are mutually exclusive modes'
      )
    }
    if (token === undefined)
      throw new Error('single-target mode requires --token')
    if (slug === undefined)
      throw new Error('single-target mode requires --slug')
    if (ep === undefined) throw new Error('single-target mode requires --ep')
    return {
      mode: 'single',
      limit,
      maxEpisodes,
      dry: hasFlag('--dry'),
      sidecarUrl:
        flagValue('--sidecar-url') ??
        process.env.MIRURO_SIDECAR_URL ??
        'http://127.0.0.1:8099',
      token,
      slug,
      ep,
      audio: audioArg as MiruroWatchAudio,
    }
  }
  return {
    mode: 'targets',
    limit,
    maxEpisodes,
    dry: hasFlag('--dry'),
    sidecarUrl:
      flagValue('--sidecar-url') ??
      process.env.MIRURO_SIDECAR_URL ??
      'http://127.0.0.1:8099',
    audio: audioArg as MiruroWatchAudio,
  }
}

/** Mints the S3 watch URL exactly: `/watch/{token}/{slug}?ep={n}&audio={sub|dub}`. */
export const buildWatchUrl = (
  token: string,
  slug: string,
  ep: number,
  audio: MiruroWatchAudio
): string => `${MIRURO_ORIGIN}/watch/${token}/${slug}?ep=${ep}&audio=${audio}`

/**
 * Enumerates the episode targets of a title from its stored counts (S3 rule:
 * sub while `n <= subCount`, dub while `n <= dubCount`), bounded by
 * `maxEpisodes` per audio (`0` = unlimited). Numbers are never invented:
 * they are bounded by the counts the `/info` SSR itself carried.
 */
export const enumerateEpisodeTargets = (
  title: Pick<MiruroTitle, 'subCount' | 'dubCount'>,
  maxEpisodes: number
): readonly EpisodeTarget[] => {
  const targets: EpisodeTarget[] = []
  const subBound =
    maxEpisodes === 0 ? title.subCount : Math.min(title.subCount, maxEpisodes)
  const dubBound =
    maxEpisodes === 0 ? title.dubCount : Math.min(title.dubCount, maxEpisodes)
  for (let ep = 1; ep <= subBound; ep++) targets.push({ ep, audio: 'sub' })
  for (let ep = 1; ep <= dubBound; ep++) targets.push({ ep, audio: 'dub' })
  return targets
}

/**
 * The typed sidecar envelope travels inside the FetchError snippet (upstream
 * errors arrive as HTTP 502 + `{"error":{code,message}}`); same shape as
 * `miruroSeed.ts` (kept in sync until the shared helper gets a testable home).
 */
const sidecarEnvelope = (
  snippet: string | undefined
): { code: string; message: string } | null => {
  if (snippet === undefined) return null
  try {
    const parsed = JSON.parse(snippet) as {
      error?: { code?: string; message?: string }
    }
    if (parsed.error?.code === undefined) return null
    return { code: parsed.error.code, message: parsed.error.message ?? '' }
  } catch {
    return null
  }
}

export const asSeedFailure = (
  stage: SeedStage,
  label: string,
  error: unknown
): SeedFailure => {
  if (error instanceof FetchError) {
    const envelope = sidecarEnvelope(error.snippet)
    return {
      stage,
      label,
      code: envelope?.code ?? error.kind,
      message:
        envelope === null
          ? error.message
          : `${envelope.message} (${error.message})`,
    }
  }
  if (error instanceof MiruroParseError) {
    return { stage, label, code: 'parse_error', message: error.message }
  }
  return {
    stage,
    label,
    code: 'error',
    message: error instanceof Error ? error.message : String(error),
  }
}

export const formatSeedFailure = (failure: SeedFailure): string =>
  `  · [${failure.stage}/${failure.code}] ${failure.label}: ${failure.message}`

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface SidecarFetch {
  readonly status: number
  readonly url: string
  readonly html: string
}

const fetchWatchPage = async (
  sidecarUrl: string,
  url: string
): Promise<string> => {
  const response = await fetcher<SidecarFetch>({
    url: `${sidecarUrl}/fetch`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    timeoutMs: FETCH_TIMEOUT_MS,
  })
  return response.html
}

interface SeedAccumulator {
  readonly rows: MiruroEpisodeInsert[]
  readonly subs: MiruroEpisodeSubtitleInsert[]
  readonly duplicateVariants: Set<string>
  readonly failures: SeedFailure[]
}

const processTarget = async (
  accumulator: SeedAccumulator,
  args: SeedArgs,
  token: string,
  slug: string,
  target: EpisodeTarget
): Promise<boolean> => {
  const label = `${slug} · ep ${target.ep} ${target.audio}`
  const url = buildWatchUrl(token, slug, target.ep, target.audio)
  try {
    const html = await fetchWatchPage(args.sidecarUrl, url)
    let watch
    try {
      watch = parseMiruroWatch(html, target.audio)
    } catch (error) {
      accumulator.failures.push(asSeedFailure('parse', label, error))
      return false
    }
    if (watch.episodeNumber !== target.ep) {
      accumulator.failures.push({
        stage: 'check',
        label,
        code: 'ep_mismatch',
        message: `the page declared episode ${watch.episodeNumber} for the requested ep ${target.ep}`,
      })
      return false
    }
    try {
      const built = buildMiruroEpisodeRows(watch, token)
      accumulator.rows.push(...built.rows)
      accumulator.subs.push(...built.subs)
      for (const duplicate of built.duplicateVariants) {
        accumulator.duplicateVariants.add(`${label} · ${duplicate}`)
      }
      return true
    } catch (error) {
      accumulator.failures.push(asSeedFailure('build', label, error))
      return false
    }
  } catch (error) {
    accumulator.failures.push(asSeedFailure('fetch', label, error))
    return false
  }
}

const main = async (): Promise<void> => {
  const args = parseEpisodeSeedArgs(process.argv.slice(2))
  const accumulator: SeedAccumulator = {
    rows: [],
    subs: [],
    duplicateVariants: new Set(),
    failures: [],
  }

  let targets: ReadonlyArray<{
    token: string
    slug: string
    target: EpisodeTarget
  }> = []
  if (args.mode === 'single') {
    targets = [
      {
        token: args.token ?? '',
        slug: args.slug ?? '',
        target: { ep: args.ep ?? 0, audio: args.audio },
      },
    ]
  } else {
    const titles = await db
      .select()
      .from(miruroTitle)
      .orderBy(miruroTitle.id)
      .limit(args.limit)
    const planned: Array<{
      token: string
      slug: string
      targets: readonly EpisodeTarget[]
    }> = []
    for (const title of titles) {
      const episodeTargets = enumerateEpisodeTargets(title, args.maxEpisodes)
      if (episodeTargets.length === 0) {
        accumulator.failures.push({
          stage: 'target',
          label: `${title.slug} · ${title.token}`,
          code: 'zero_episodes',
          message: 'the stored counts are 0/0: no watch URL is minteable (S3)',
        })
        continue
      }
      planned.push({
        token: title.token,
        slug: title.slug,
        targets: episodeTargets,
      })
    }
    targets = planned.flatMap((entry) =>
      entry.targets.map((target) => ({
        token: entry.token,
        slug: entry.slug,
        target,
      }))
    )
  }

  let fetched = 0
  for (const [index, entry] of targets.entries()) {
    if (index > 0) await sleep(PACE_MS)
    const ok = await processTarget(
      accumulator,
      args,
      entry.token,
      entry.slug,
      entry.target
    )
    if (ok) fetched += 1
  }

  let upserted = 0
  let subsUpserted = 0
  if (args.dry) {
    console.log(
      JSON.stringify(
        { episodeRows: accumulator.rows, subtitleRows: accumulator.subs },
        null,
        2
      )
    )
  } else {
    for (const row of accumulator.rows) {
      try {
        await upsertMiruroEpisode(db, row)
        upserted += 1
      } catch (error) {
        accumulator.failures.push(
          asSeedFailure(
            'upsert',
            `${row.provider}/${row.serverName} · ${row.token} · ep ${row.episodeNumber}`,
            error
          )
        )
      }
    }
    for (const row of accumulator.subs) {
      try {
        await upsertMiruroEpisodeSubtitle(db, row)
        subsUpserted += 1
      } catch (error) {
        accumulator.failures.push(
          asSeedFailure(
            'upsert',
            `${row.token} · ep ${row.episodeNumber} · ${row.provider}/${row.language}`,
            error
          )
        )
      }
    }
  }

  for (const duplicate of accumulator.duplicateVariants) {
    console.log(`  ~ duplicate variant dropped: ${duplicate}`)
  }
  console.log(
    `✓ miruro episode seed${args.dry ? ' (dry)' : ''}: watch ${fetched}/${targets.length} · rows ${accumulator.rows.length} · subs ${accumulator.subs.length} · ${
      args.dry
        ? 'no upsert'
        : `upserts ${upserted} · sub upserts ${subsUpserted}`
    } · failures ${accumulator.failures.length}`
  )
  for (const failure of accumulator.failures) {
    console.log(formatSeedFailure(failure))
  }
  if (fetched === 0 && targets.length > 0) {
    process.exit(1)
  }
  process.exit(0)
}

// `import.meta.main` keeps the script importable so its pure helpers stay
// unit-testable without triggering a run (miruroSeed.ts precedent runs bare;
// this unit needs its arg parsing and enumeration in tests).
if (import.meta.main) {
  await main()
}
