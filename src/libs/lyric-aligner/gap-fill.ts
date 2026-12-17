/**
 * @module lyric-aligner/gap-fill
 * Sung stretches that no aligned line covers (pure). Each one first tries the
 * lyric lines between its neighbours; when none matches, the transcript text
 * itself is shown (`sourceIndex` past the lyric lines, see `isExtra`), so the
 * display never hides what is audibly sung.
 */
import { alignGlobal } from './align-global.js'
import { nearIndices, officialFor } from './official-line.js'
import { transcriptLines } from './transcript-lines.js'
import type { AlignedLine, TranscriptWord } from './types.js'

const MARGIN_MS = 150
const JOIN_S = 1
const MIN_WORDS = 3

export interface FilledLines {
  lines: AlignedLine[]
  /** Texts of transcript-only lines; line `i` has `sourceIndex` n + i. */
  extra: string[]
}

/** True when `line` covers the instant `ms` of the audio. */
function covers(line: AlignedLine, ms: number): boolean {
  const end = line.endMs ?? line.timeMs + 4000
  return ms >= line.timeMs - MARGIN_MS && ms <= end + MARGIN_MS
}

/** Runs of >= 3 uncovered words, words < 1 s apart joined. */
export function uncoveredRuns(
  lines: AlignedLine[],
  words: TranscriptWord[]
): TranscriptWord[][] {
  const runs: TranscriptWord[][] = []
  let run: TranscriptWord[] = []
  for (const word of words) {
    if (lines.some((line) => covers(line, word.start * 1000))) continue
    const last = run[run.length - 1]
    if (last && word.start - last.end >= JOIN_S) {
      runs.push(run)
      run = []
    }
    run.push(word)
  }
  if (run.length > 0) runs.push(run)
  return runs.filter((run) => run.length >= MIN_WORDS)
}

/** Add a line (lyric or transcript) for every uncovered sung stretch. */
export function fillGaps(
  lines: AlignedLine[],
  texts: string[],
  words: TranscriptWord[]
): FilledLines {
  const filled = [...lines]
  const extra: string[] = []
  const used = new Set(lines.map((line) => line.sourceIndex))
  for (const run of uncoveredRuns(lines, words)) {
    const start = (run[0] as TranscriptWord).start * 1000
    const end = (run[run.length - 1] as TranscriptWord).end * 1000
    const before = lines.filter((l) => l.timeMs < start).at(-1)?.sourceIndex
    const after = lines.find((l) => l.timeMs > end)?.sourceIndex
    const low = before === undefined ? 0 : before + 1
    const high = after === undefined ? texts.length - 1 : after - 1
    const indices = Array.from(
      { length: Math.max(0, high - low + 1) },
      (_, i) => low + i
    )
    const near = alignGlobal(
      indices.map((i) => texts[i] as string),
      [],
      run,
      end
    ).lines
    if (near.length > 0) {
      for (const line of near) {
        const sourceIndex = indices[line.sourceIndex] as number
        used.add(sourceIndex)
        filled.push({ ...line, sourceIndex })
      }
      continue
    }
    const candidates = nearIndices(before, after, texts.length)
    for (const line of transcriptLines(run)) {
      const official = officialFor(line, texts, candidates, used)
      if (official) {
        filled.push(official)
        continue
      }
      filled.push({ ...line, sourceIndex: texts.length + extra.length })
      extra.push(line.text)
    }
  }
  filled.sort((a, b) => a.timeMs - b.timeMs)
  return { lines: filled, extra }
}

/** Drop the placeholder `sourceIndex` of transcript-only lines. */
export function stripExtra<T extends { sourceIndex?: number }>(
  lines: T[],
  lyricCount: number
): T[] {
  return lines.map((line) => {
    if (line.sourceIndex === undefined || line.sourceIndex < lyricCount)
      return line
    const { sourceIndex: _drop, ...rest } = line
    return rest as T
  })
}
