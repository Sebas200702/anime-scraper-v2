/**
 * @module lyric-aligner/lyrics-outcome
 * Output rows of a cut whose lines are the stored lyrics, aligned to the
 * audio; sung stretches no lyric line explains are filled from the transcript.
 */
import type { Aligned } from './align-stage.js'
import { buildOutput } from './cut-output.js'
import { fillGaps, stripExtra } from './gap-fill.js'
import { decideStatus } from './lrc.js'
import type { TranscriptLyricsMode } from './transcript-lines.js'
import type { SongTranslator } from './translate/gemini-translate.js'
import type { LyricsRecord, Outcome, Translator } from './types.js'

export interface LyricsOutcomeInput {
  result: Aligned
  alignThreshold: number
  minMatched: number
  mode: TranscriptLyricsMode
  lyrics: LyricsRecord
  texts: string[]
  times: number[]
  lang: string
  targets: string[]
  durationMs: number
  translator: Translator | null
  song?: SongTranslator | null
  warn?: (message: string) => void
}

/** `aligned` (gaps filled) or `plain` (every lyric line at 0 ms). */
export async function lyricsOutcome(i: LyricsOutcomeInput): Promise<Outcome> {
  const { result, texts } = i
  const status = decideStatus(
    result.confidence,
    result.matched,
    i.alignThreshold,
    i.minMatched
  )
  let lines = texts.map((text, n) => ({ timeMs: 0, text, sourceIndex: n }))
  let all = texts
  if (status === 'aligned') {
    lines = result.lines
    if (i.mode !== 'never' && result.transcript.length > 0) {
      const filled = fillGaps(lines, texts, result.transcript)
      lines = filled.lines
      all = [...texts, ...filled.extra]
    }
  }
  const built = await buildOutput({
    lines,
    lang: i.lang,
    targets: i.targets,
    lyrics: i.lyrics,
    texts: all,
    times: i.times,
    translator: i.translator,
    song: i.song,
    warn: i.warn,
  })
  return {
    status,
    lines: stripExtra(built, texts.length),
    confidence: result.confidence,
    durationMs: i.durationMs,
  }
}
