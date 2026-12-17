/**
 * @module lyric-aligner/occurrences
 * Read per-line occurrences (with per-word timings) off a Viterbi path.
 */
import type { AlignedLine, Unit, WordTiming } from './types.js'
const MIN_OCC_COVERAGE = 0.4
const WEAK_REPEAT = 0.5
const UNCERTAIN_MS_PER_LINE = 800

export type Pair = [number, number]
interface Span {
  line: number
  pairs: Pair[]
}
export interface Occurrence {
  line: number
  start: number
  end: number
  conf: number
  words: WordTiming[]
}

export const round2 = (value: number) => Math.round(value * 100) / 100

export function spansOf(
  path: number[],
  emit: number[][],
  toks: Unit[]
): Span[] {
  const spans: Span[] = []
  path.forEach((k, j) => {
    const line = toks[k]?.line ?? -1
    let span = spans[spans.length - 1]
    if (!span || span.line !== line) {
      span = { line, pairs: [] }
      spans.push(span)
    }
    if ((emit[j]?.[k] ?? -1) > 0) span.pairs.push([j, k])
  })
  return spans
}

/** One entry per lyric unit of the line; unmatched ones are interpolated. */
function wordsOf(
  pairs: Pair[],
  toks: Unit[],
  asr: Unit[],
  lineToks: number[]
): WordTiming[] {
  const found = new Map<number, [number, number]>()
  for (const [j, k] of pairs) {
    const unit = asr[j] as Unit
    found.set(k, [unit.start, unit.end])
  }
  return lineToks.map((k, pos) => {
    const hit = found.get(k)
    let s: number
    let e: number
    if (hit) {
      ;[s, e] = hit
    } else {
      const before = lineToks
        .slice(0, pos)
        .filter((x) => found.has(x))
        .map((x) => (found.get(x) as [number, number])[1])
      const after = lineToks
        .slice(pos + 1)
        .filter((x) => found.has(x))
        .map((x) => (found.get(x) as [number, number])[0])
      const hi0 = after[0]
      const lo = before[before.length - 1] ?? hi0 ?? 0
      const hi = hi0 ?? lo
      s = e = lo + (hi - lo) * 0.5
    }
    return {
      text: (toks[k] as Unit).raw,
      startMs: Math.round(s * 1000),
      endMs: Math.round(e * 1000),
    }
  })
}

export function occurrencesOf(
  spans: Span[],
  toks: Unit[],
  asr: Unit[]
): Occurrence[] {
  const byLine = new Map<number, number[]>()
  toks.forEach((tok, k) => {
    byLine.set(tok.line, [...(byLine.get(tok.line) ?? []), k])
  })
  const occ: Occurrence[] = []
  for (const { line, pairs } of spans) {
    const lineToks = byLine.get(line) ?? []
    const distinct = new Set(pairs.map(([, k]) => k)).size
    const coverage = distinct / lineToks.length
    if (
      distinct < Math.min(2, lineToks.length) ||
      coverage < MIN_OCC_COVERAGE
    ) {
      continue
    }
    const first = asr[(pairs[0] as Pair)[0]] as Unit
    const last = asr[(pairs[pairs.length - 1] as Pair)[0]] as Unit
    occ.push({
      line,
      start: first.start,
      end: Math.max(last.end, first.start),
      conf: round2(coverage),
      words: wordsOf(pairs, toks, asr, lineToks),
    })
  }
  const strong = new Set(
    occ.filter((o) => o.conf >= WEAK_REPEAT).map((o) => o.line)
  )
  // a weak partial hit of a line heard properly elsewhere is a false repeat
  return occ.filter((o) => o.conf >= WEAK_REPEAT || !strong.has(o.line))
}

/** Unsung-looking lines between two consecutive occurrences with a gap. */
export function uncertainOf(
  occ: Occurrence[],
  texts: string[],
  present: Set<number>
) {
  const out: AlignedLine[] = []
  for (let i = 0; i + 1 < occ.length; i++) {
    const a = occ[i] as Occurrence
    const b = occ[i + 1] as Occurrence
    const missing: number[] = []
    for (let x = a.line + 1; x < b.line; x++)
      if (!present.has(x)) missing.push(x)
    const gap = (b.start - a.end) * 1000
    if (missing.length === 0 || b.line - a.line !== missing.length + 1) continue
    if (gap < UNCERTAIN_MS_PER_LINE * missing.length) continue
    const step = gap / missing.length
    missing.forEach((index, n) => {
      const t = a.end * 1000 + step * n
      out.push({
        timeMs: Math.round(t),
        endMs: Math.round(t + step),
        text: texts[index] as string,
        sourceIndex: index,
        confidence: 0,
        uncertain: true,
      })
    })
  }
  return out
}
