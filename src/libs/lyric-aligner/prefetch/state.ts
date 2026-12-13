/**
 * @module lyric-aligner/prefetch/state
 * Per-song attempt log of the lyrics prefetch, a small JSON file (no DB
 * schema). `found` is final; `none` is retried after 30 days, `error` after
 * one day.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export type PrefetchResult = 'found' | 'none' | 'error'

const DAY_MS = 86_400_000
export const RETRY_AFTER_MS: Record<'none' | 'error', number> = {
  none: 30 * DAY_MS,
  error: DAY_MS,
}

interface Entry {
  lastTried: string
  result: PrefetchResult
}

export interface PrefetchState {
  /** False when the song was found, or tried too recently for its result. */
  shouldTry(musicId: number): boolean
  record(musicId: number, result: PrefetchResult): void
  /** Songs recorded as `found`, with their last attempt time. */
  found(): { musicId: number; lastTried: Date }[]
}

/** Open the state file (missing or unreadable means empty). */
export function loadPrefetchState(
  path: string,
  now: () => Date = () => new Date()
): PrefetchState {
  let entries: Record<string, Entry> = {}
  try {
    entries = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Entry>
  } catch {
    // first run
  }
  return {
    shouldTry(musicId) {
      const entry = entries[String(musicId)]
      if (!entry) return true
      if (entry.result === 'found') return false
      const age = now().getTime() - new Date(entry.lastTried).getTime()
      return !(age < RETRY_AFTER_MS[entry.result])
    },
    found() {
      return Object.entries(entries)
        .filter(([, entry]) => entry.result === 'found')
        .map(([id, entry]) => ({
          musicId: Number(id),
          lastTried: new Date(entry.lastTried),
        }))
    },
    record(musicId, result) {
      entries[String(musicId)] = { lastTried: now().toISOString(), result }
      mkdirSync(dirname(path), { recursive: true })
      const temporary = `${path}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(entries))
      renameSync(temporary, path)
    },
  }
}
