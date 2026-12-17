/**
 * @module lyric-aligner/db/store
 * PostgreSQL access for the aligner (node-postgres). Statements live in
 * `sql.ts`; JSON written to `music_lyric_cut.lines` is the repo-B
 * `LyricCutLine[]` schema, unchanged.
 */
import { Pool } from 'pg'
import type { Job, LyricsRecord, Outcome, OutputLine } from '../types.js'
import {
  CLAIM_SQL,
  FINISH_SQL,
  RELEASE_SQL,
  SELECT_AUDIO_SQL,
  SELECT_CUTS_OF_MUSIC_SQL,
  SELECT_CUT_SQL,
  SELECT_LYRICS_SQL,
  SELECT_REPAIRABLE_CUTS_SQL,
  SWEEP_SQL,
  UPDATE_CUT_LINES_SQL,
} from './sql.js'

/** A stored cut row. */
export interface CutRow extends Job {
  status: string
  confidence: number | null
  lines: OutputLine[] | null
}

export interface Store {
  claim(): Promise<Job | null>
  sweep(): Promise<void>
  getCut(cutKey: string): Promise<CutRow | null>
  lyrics(musicId: number): Promise<LyricsRecord | null>
  audioUrl(versionId: number, musicId: number): Promise<string | null>
  cutsOfMusic(musicId: number): Promise<CutRow[]>
  /** Aligned and plain cuts with lines (for `lyrics:translate --missing`). */
  repairableCuts(): Promise<CutRow[]>
  saveCutLines(id: number, lines: OutputLine[]): Promise<void>
  finish(id: number, outcome: Outcome): Promise<void>
  release(id: number, status: string, error: string): Promise<void>
  close(): Promise<void>
}

/** Open a store on `databaseUrl`. */
export function createStore(
  databaseUrl: string,
  opts: { maxAttempts: number; retryDelayS: number }
): Store {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 })
  return {
    async claim() {
      const { rows } = await pool.query(CLAIM_SQL, [
        opts.maxAttempts,
        opts.retryDelayS,
      ])
      return (rows[0] as Job | undefined) ?? null
    },
    async sweep() {
      await pool.query(SWEEP_SQL, [opts.maxAttempts])
    },
    async getCut(cutKey) {
      const { rows } = await pool.query(SELECT_CUT_SQL, [cutKey])
      return (rows[0] as CutRow | undefined) ?? null
    },
    async lyrics(musicId) {
      const { rows } = await pool.query(SELECT_LYRICS_SQL, [musicId])
      return (rows[0] as LyricsRecord | undefined) ?? null
    },
    async audioUrl(versionId, musicId) {
      const { rows } = await pool.query(SELECT_AUDIO_SQL, [versionId, musicId])
      return (rows[0] as { url: string } | undefined)?.url ?? null
    },
    async cutsOfMusic(musicId) {
      const { rows } = await pool.query(SELECT_CUTS_OF_MUSIC_SQL, [musicId])
      return rows as CutRow[]
    },
    async repairableCuts() {
      const { rows } = await pool.query(SELECT_REPAIRABLE_CUTS_SQL)
      return rows as CutRow[]
    },
    async saveCutLines(id, lines) {
      await pool.query(UPDATE_CUT_LINES_SQL, [id, JSON.stringify(lines)])
    },
    async finish(id, outcome) {
      const lines =
        outcome.lines.length > 0 ? JSON.stringify(outcome.lines) : null
      await pool.query(FINISH_SQL, [
        id,
        outcome.status,
        lines,
        outcome.confidence,
        outcome.durationMs,
        outcome.error ?? null,
      ]) // prettier-ignore
    },
    async release(id, status, error) {
      await pool.query(RELEASE_SQL, [id, status, error])
    },
    close: () => pool.end(),
  }
}
