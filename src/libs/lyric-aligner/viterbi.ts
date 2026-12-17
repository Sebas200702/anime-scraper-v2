/**
 * @module lyric-aligner/viterbi
 * Free-jump Viterbi of ASR units over lyric units (pure).
 *
 * The cut may be a re-edit of the song (sections reordered or repeated), so
 * the path may leap to any lyric line start for a fixed penalty instead of
 * staying monotonic. `prior` adds a weak pull toward the original LRC time.
 */
import { similarity } from './tokens.js'
import type { Unit } from './types.js'

const NEG = -1e9
export const MATCH_MIN = 0.7

/** Positive for a fuzzy match (>= 0.7), -1 otherwise. */
export function emission(asr: Unit, lyric: Unit): number {
  const s = similarity(asr.norm, lyric.norm)
  return s >= MATCH_MIN ? 1 + (2 * (s - MATCH_MIN)) / (1 - MATCH_MIN) : -1
}

export interface ViterbiOptions {
  timesS?: number[]
  durationS?: number
  jump?: number
  extra?: number
  skip?: number
  priorWeight?: number
}

function argmax(values: ArrayLike<number>): number {
  let best = 0
  for (let k = 1; k < values.length; k++) {
    if ((values[k] as number) > (values[best] as number)) best = k
  }
  return best
}

/** Best lyric-unit index per ASR unit, and the emission matrix. */
export function viterbi(
  words: Unit[],
  toks: Unit[],
  options: ViterbiOptions = {}
): { path: number[]; emit: number[][] } {
  const { timesS, durationS = 0 } = options
  const { jump = -1.5, extra = -0.6, skip = -0.4, priorWeight = 0.5 } = options
  const n = toks.length
  const m = words.length
  const firsts = new Set<number>()
  toks.forEach((tok, k) => {
    if (k === 0 || toks[k - 1]?.line !== tok.line) firsts.add(k)
  })
  const usePrior = Boolean(timesS && timesS.length > 0 && durationS > 0)
  const emit = words.map((word) =>
    toks.map((tok) => {
      const base = emission(word, tok)
      if (!usePrior || !timesS) return base
      const dev = Math.abs((timesS[tok.line] ?? 0) - word.start) / durationS
      return base - priorWeight * Math.min(dev, 1.5)
    })
  )
  let value = Array.from(
    { length: n },
    (_, k) => (emit[0]?.[k] ?? 0) + (firsts.has(k) ? 0 : -2)
  )
  const back: number[][] = [Array.from({ length: n }, (_, k) => k)]
  for (let j = 1; j < m; j++) {
    const bestK = argmax(value)
    const bestV = value[bestK] as number
    const next = new Array<number>(n).fill(NEG)
    const ptr = new Array<number>(n).fill(0)
    for (let k = 0; k < n; k++) {
      let cv = (value[k] as number) + extra
      let ck = k
      const consider = (v: number, from: number) => {
        if (v > cv || (v === cv && from > ck)) {
          cv = v
          ck = from
        }
      }
      for (const step of [1, 2, 3]) {
        if (k >= step)
          consider((value[k - step] as number) + skip * (step - 1), k - step)
      }
      consider(bestV + jump + (firsts.has(k) ? 0 : -1), bestK)
      next[k] = cv + (emit[j]?.[k] ?? 0)
      ptr[k] = ck
    }
    value = next
    back.push(ptr)
  }
  const path = new Array<number>(m).fill(0)
  let k = argmax(value)
  for (let j = m - 1; j >= 0; j--) {
    path[j] = k
    k = back[j]?.[k] ?? 0
  }
  return { path, emit }
}
