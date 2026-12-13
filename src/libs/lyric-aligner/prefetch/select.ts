/**
 * @module lyric-aligner/prefetch/select
 * Which songs the prefetch asks for, most popular anime first.
 */
import type { Pool } from 'pg'
import { PREFETCH_CANDIDATES_SQL } from './select-sql.js'
import type { PrefetchState } from './state.js'

export interface PrefetchCandidate {
  musicId: number
  /** Cut played by the player (`version:<id>`). */
  versionId: number
  /** `music_version.music_id` of that version; must equal `musicId`. */
  versionMusicId: number
  popularityRank: number | null
  members: number | null
}

export interface Selection {
  /** Ranked songs still worth trying. */
  queue: PrefetchCandidate[]
  /** Candidates left out by the attempt log. */
  skipped: number
}

const rank = (value: number | null) => value ?? Number.POSITIVE_INFINITY

/** Rank by popularity, then members, and drop what the state says to skip. */
export function selectPrefetch(
  candidates: PrefetchCandidate[],
  state: PrefetchState
): Selection {
  const valid = candidates.filter((c) => c.versionMusicId === c.musicId)
  const queue = valid
    .filter((c) => state.shouldTry(c.musicId))
    .sort(
      (a, b) =>
        rank(a.popularityRank) - rank(b.popularityRank) ||
        (b.members ?? 0) - (a.members ?? 0) ||
        a.musicId - b.musicId
    )
  return { queue, skipped: valid.length - queue.length }
}

/** Candidates from node-postgres. */
export async function pgPrefetchCandidates(
  pool: Pool
): Promise<PrefetchCandidate[]> {
  const { rows } = await pool.query(PREFETCH_CANDIDATES_SQL)
  return rows as PrefetchCandidate[]
}
