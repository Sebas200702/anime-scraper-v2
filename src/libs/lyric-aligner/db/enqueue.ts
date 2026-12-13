/**
 * @module lyric-aligner/db/enqueue
 * Feed the cut queue with the songs of the most popular anime first (pure
 * ranking plus a thin SQL layer). LOCAL databases only: production queues are
 * filled by the maintainer, never from here.
 */
import type { Pool } from 'pg'
import { CANDIDATES_SQL, INSERT_PENDING_SQL } from './enqueue-sql.js'

/** A song that could be queued. */
export interface Candidate {
  musicId: number
  /** Cut played by the player: lowest version with a resolved resolution. */
  versionId: number
  /** `music_version.music_id` of that version; must equal `musicId`. */
  versionMusicId: number
  /** Best (lowest) `anime.popularity_rank` among the song's anime. */
  popularityRank: number | null
  members: number | null
  /** Status of the existing `version:<id>` cut row, if any. */
  existingStatus: string | null
}

/** What `enqueuePopular` needs from the database. */
export interface EnqueueDb {
  candidates(): Promise<Candidate[]>
  /** Insert a pending cut; false when the row already exists. */
  insertPending(musicId: number, cutKey: string): Promise<boolean>
}

export interface EnqueueReport {
  /** Songs with synced lyrics, a playable cut and no aligned cut. */
  eligible: number
  /** Eligible songs that already have a row for their cut. */
  alreadyQueued: number
  inserted: number
  limit: number
  dryRun: boolean
}

const rank = (value: number | null) => value ?? Number.POSITIVE_INFINITY

/** Not yet queued songs, most popular anime first, at most `limit`. */
export function rankCandidates(
  candidates: Candidate[],
  limit: number
): Candidate[] {
  return candidates
    .filter((c) => c.existingStatus === null && c.versionMusicId === c.musicId)
    .sort(
      (a, b) =>
        rank(a.popularityRank) - rank(b.popularityRank) ||
        (b.members ?? 0) - (a.members ?? 0) ||
        a.musicId - b.musicId
    )
    .slice(0, Math.max(0, limit))
}

/** Create the missing pending rows for the top `limit` songs. Idempotent. */
export async function enqueuePopular(
  db: EnqueueDb,
  options: { limit: number; dryRun: boolean }
): Promise<EnqueueReport> {
  const all = await db.candidates()
  const chosen = rankCandidates(all, options.limit)
  let inserted = 0
  for (const song of chosen) {
    if (options.dryRun) inserted++
    else if (await db.insertPending(song.musicId, `version:${song.versionId}`))
      inserted++
  }
  return {
    eligible: all.length,
    alreadyQueued: all.filter((c) => c.existingStatus !== null).length,
    inserted,
    limit: options.limit,
    dryRun: options.dryRun,
  }
}

/** `EnqueueDb` backed by node-postgres. */
export function pgEnqueueDb(pool: Pool): EnqueueDb {
  return {
    async candidates() {
      const { rows } = await pool.query(CANDIDATES_SQL)
      return rows as Candidate[]
    },
    async insertPending(musicId, cutKey) {
      const result = await pool.query(INSERT_PENDING_SQL, [musicId, cutKey])
      return (result.rowCount ?? 0) > 0
    },
  }
}
