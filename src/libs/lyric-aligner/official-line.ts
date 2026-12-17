/**
 * @module lyric-aligner/official-line
 * Swap a transcript-derived line for the official lyric line it is a mishearing
 * of (pure). The official line keeps its `sourceIndex`, so translations apply
 * and the line counts as matched; times stay those of the audio.
 */
import {
  OFFICIAL_CONFIDENCE,
  OFFICIAL_MATCH_THRESHOLD,
  lineSimilarity,
} from './official-match.js'
import type { AlignedLine, WordTiming } from './types.js'

/** How many lyric indices around a gap neighbour are still "near". */
export const NEAR_INDICES = 4

/** Official line indices near the neighbours' `sourceIndex` of a gap. */
export function nearIndices(
  before: number | undefined,
  after: number | undefined,
  count: number
): number[] {
  const near = new Set<number>()
  const around = (index: number | undefined) => {
    if (index === undefined) return
    for (let d = -NEAR_INDICES; d <= NEAR_INDICES; d++) near.add(index + d)
  }
  around(before)
  around(after)
  return [...near].filter((i) => i >= 0 && i < count).sort((a, b) => a - b)
}

/** Word timings of `text` inside the span of `line` (same count: reuse). */
export function retime(text: string, line: AlignedLine): WordTiming[] {
  const tokens = text.split(/\s+/).filter(Boolean)
  const old = line.words ?? []
  if (old.length === tokens.length)
    return tokens.map((token, i) => ({
      ...(old[i] as WordTiming),
      text: token,
    }))
  const start = line.timeMs
  const span = Math.max(1, (line.endMs ?? start + 1000) - start)
  const total = tokens.reduce((sum, token) => sum + token.length, 0)
  let at = start
  return tokens.map((token) => {
    const end = at + Math.round((span * token.length) / total)
    const timing = { text: token, startMs: at, endMs: end }
    at = end
    return timing
  })
}

/**
 * The most similar unused official line, or `null` when none reaches
 * `OFFICIAL_MATCH_THRESHOLD`. `used` is updated with the chosen index.
 */
export function officialFor(
  line: AlignedLine,
  texts: string[],
  candidates: number[],
  used: Set<number>
): AlignedLine | null {
  let best = -1
  let bestScore = OFFICIAL_MATCH_THRESHOLD
  for (const index of candidates) {
    if (used.has(index)) continue
    const score = lineSimilarity(line.text, texts[index] as string)
    if (score >= bestScore) {
      best = index
      bestScore = score
    }
  }
  if (best < 0) return null
  used.add(best)
  const text = texts[best] as string
  return {
    ...line,
    text,
    sourceIndex: best,
    confidence: OFFICIAL_CONFIDENCE,
    words: retime(text, line),
  }
}
