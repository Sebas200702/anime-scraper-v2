import {
  type Occurrence,
  occurrencesOf,
  round2,
  spansOf,
  uncertainOf,
} from './occurrences.js'
/**
 * @module lyric-aligner/align-global
 * Global lyric alignment for cuts that may be reordered re-edits (pure).
 *
 * A free-jump Viterbi (see `viterbi.ts`) reads occurrences off the path: one
 * entry per stretch of audio sung from one lyric line, ordered by audio time.
 * A line may occur several times (repeated chorus) or not at all (the cut
 * skipped it). `cutWindow` is the set of source lines present.
 */
import { asrUnits, lyricUnits } from './tokens.js'
import type {
  AlignedLine,
  GlobalAlignment,
  TranscriptWord,
  Unit,
  WordTiming,
} from './types.js'
import { viterbi } from './viterbi.js'

const FULL_LENGTH_RATIO = 0.9

/** Align ASR `words` against lyric `texts` (optionally LRC `timesMs`). */
export function alignGlobal(
  texts: string[],
  timesMs: number[],
  words: TranscriptWord[],
  durationMs: number,
  includeUncertain = false
): GlobalAlignment {
  const empty = {
    lines: [],
    confidence: 0,
    cutWindow: [],
    durationMs,
    explained: 0,
  }
  const toks = lyricUnits(texts)
  const asr = asrUnits(words)
  if (toks.length === 0 || asr.length === 0) return empty
  const last = timesMs[timesMs.length - 1] ?? 0
  const full =
    timesMs.length > 0 && last > 0 && durationMs >= FULL_LENGTH_RATIO * last
  const { path, emit } = viterbi(asr, toks, {
    timesS: full ? timesMs.map((t) => t / 1000) : undefined,
    durationS: durationMs / 1000,
  })
  const hits = path.filter((k, j) => (emit[j]?.[k] ?? -1) > 0).length
  const rawExplained = hits / asr.length
  const explained = round2(rawExplained)
  const occ = occurrencesOf(spansOf(path, emit, toks), toks, asr)
  if (occ.length === 0) return { ...empty, explained }
  occ.sort((a, b) => a.start - b.start)
  let lines: AlignedLine[] = occ.map((o) => ({
    timeMs: Math.round(o.start * 1000),
    endMs: Math.round(o.end * 1000),
    text: texts[o.line] as string,
    sourceIndex: o.line,
    confidence: o.conf,
    words: o.words,
  }))
  const present = new Set(occ.map((o) => o.line))
  if (includeUncertain) {
    lines = [...lines, ...uncertainOf(occ, texts, present)].sort(
      (a, b) => a.timeMs - b.timeMs
    )
  }
  const meanConf = occ.reduce((sum, o) => sum + o.conf, 0) / occ.length
  return {
    lines,
    confidence: round2(0.5 * rawExplained + 0.5 * meanConf),
    cutWindow: [...present].sort((a, b) => a - b),
    durationMs,
    explained,
  }
}
