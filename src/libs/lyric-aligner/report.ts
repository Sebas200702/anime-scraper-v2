/**
 * @module lyric-aligner/report
 * Compare two stored line sets (counts and line-start drift), no lyric text.
 */
import type { OutputLine } from './types.js'

export interface Comparison {
  oldLines: number
  newLines: number
  oldSources: number
  newSources: number
  paired: number
  medianAbsDiffMs: number | null
  maxAbsDiffMs: number | null
}

/** Pair lines by (sourceIndex, occurrence order) and measure start drift. */
export function compareLines(
  oldLines: OutputLine[],
  newLines: OutputLine[]
): Comparison {
  const keyed = (lines: OutputLine[]) => {
    const seen = new Map<number, number>()
    const map = new Map<string, number>()
    for (const line of lines) {
      const source = line.sourceIndex ?? -1
      const n = seen.get(source) ?? 0
      seen.set(source, n + 1)
      map.set(`${source}#${n}`, line.timeMs)
    }
    return map
  }
  const before = keyed(oldLines)
  const diffs: number[] = []
  for (const [key, time] of keyed(newLines)) {
    const old = before.get(key)
    if (old !== undefined) diffs.push(Math.abs(old - time))
  }
  diffs.sort((a, b) => a - b)
  const sources = (lines: OutputLine[]) =>
    new Set(lines.map((l) => l.sourceIndex)).size
  return {
    oldLines: oldLines.length,
    newLines: newLines.length,
    oldSources: sources(oldLines),
    newSources: sources(newLines),
    paired: diffs.length,
    medianAbsDiffMs: diffs.length
      ? (diffs[Math.floor(diffs.length / 2)] as number)
      : null,
    maxAbsDiffMs: diffs.length ? (diffs[diffs.length - 1] as number) : null,
  }
}

/** Aligned beats plain; otherwise higher confidence wins. */
export function isBetter(
  next: { status: string; confidence: number | null },
  stored: { status: string; confidence: number | null }
): boolean {
  const rank = (status: string) =>
    status === 'aligned' ? 2 : status === 'plain' ? 1 : 0
  if (rank(next.status) !== rank(stored.status))
    return rank(next.status) > rank(stored.status)
  return (next.confidence ?? 0) > (stored.confidence ?? 0)
}
