/**
 * @module lyric-aligner/prefetch/restamp
 * The web app stamps the pending cut a prefetch request creates with
 * `updated_at = now`, which the claim order ("newest first") reads as a real
 * user request. Putting those cuts back on the feeder stamp lets popularity
 * decide among them, while a user opening a song later still bumps its cut to
 * the front.
 */
import type { Pool } from 'pg'
import { ENQUEUED_AT } from '../db/enqueue-sql.js'
import type { PrefetchCandidate } from './select.js'
import type { PrefetchState } from './state.js'

/** A song the prefetch touched, and when. */
export interface RestampTarget {
  musicId: number
  touchedAt: Date
}

/** How far before `touchedAt` the stamp may lie (legacy runs, clock skew). */
export const RESTAMP_LOOKBACK_HOURS = 24
/** How far after `touchedAt` it may lie; later stamps are user requests. */
export const RESTAMP_GRACE_SECONDS = 120

const WHERE = `
FROM music_lyric_cut c
JOIN unnest($1::int[], $2::timestamptz[]) AS t(music_id, touched_at)
  ON c.music_id = t.music_id
WHERE c.status = 'pending' AND c.attempts = 0 AND c.lines IS NULL
  AND c.updated_at > '${ENQUEUED_AT}'
  AND c.updated_at >= t.touched_at - make_interval(hours => ${RESTAMP_LOOKBACK_HOURS})
  AND c.updated_at <= t.touched_at + make_interval(secs => ${RESTAMP_GRACE_SECONDS})`

export const RESTAMP_SQL = `
UPDATE music_lyric_cut SET updated_at = '${ENQUEUED_AT}'
WHERE id IN (SELECT c.id ${WHERE})`

export const COUNT_RESTAMP_SQL = `SELECT count(*)::int AS n ${WHERE}`

/** Songs the attempt log holds as `found`, with their last attempt time. */
export function foundTargets(state: PrefetchState): RestampTarget[] {
  return state
    .found()
    .map(({ musicId, lastTried }) => ({ musicId, touchedAt: lastTried }))
}

/**
 * Reset the pending, never-attempted, line-less cuts of `targets` to the
 * feeder stamp. `dryRun` only counts them. Returns the affected row count.
 */
export async function restampCuts(
  pool: Pick<Pool, 'query'>,
  targets: RestampTarget[],
  dryRun = false
): Promise<number> {
  if (targets.length === 0) return 0
  const params = [
    targets.map((t) => t.musicId),
    targets.map((t) => t.touchedAt.toISOString()),
  ]
  if (dryRun) {
    const { rows } = await pool.query(COUNT_RESTAMP_SQL, params)
    return Number(rows[0]?.n ?? 0)
  }
  return (await pool.query(RESTAMP_SQL, params)).rowCount ?? 0
}

/** Restamp one found song; a database failure only logs, never stops a run. */
export async function restampQuietly(
  options: {
    restamp?: (targets: RestampTarget[]) => Promise<number>
    log?: (line: string) => void
  },
  song: PrefetchCandidate,
  log: (line: string) => void
): Promise<void> {
  if (!options.restamp) return
  try {
    await options.restamp([{ musicId: song.musicId, touchedAt: new Date() }])
  } catch (error) {
    log(`[prefetch] restamp failed for music ${song.musicId}: ${error}`)
  }
}
