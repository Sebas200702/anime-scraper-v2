/**
 * @module lyric-aligner/transcript-output
 * Output rows for a cut whose lines come from the ASR transcript: the text is
 * what was sung, so there is no `sourceIndex` and stored lyric translations
 * (which belong to the wrong source) are never reused.
 */
import { buildOutput } from './cut-output.js'
import { detectLanguage } from './lrc.js'
import { TRANSCRIPT_CONFIDENCE, transcriptLines } from './transcript-lines.js'
import type { SongTranslator } from './translate/gemini-translate.js'
import type {
  Outcome,
  OutputLine,
  TranscriptWord,
  Translator,
} from './types.js'

export interface TranscriptOutputInput {
  words: TranscriptWord[]
  title: string | null
  targets: string[]
  durationMs: number | null
  translator: Translator | null
  song?: SongTranslator | null
  warn?: (message: string) => void
}

/** `aligned` outcome built from the transcript lines. */
export async function transcriptOutcome(
  input: TranscriptOutputInput
): Promise<Outcome> {
  const lines = transcriptLines(input.words)
  const texts = lines.map((line) => line.text)
  const built = await buildOutput({
    lines,
    lang: detectLanguage(texts),
    targets: input.targets,
    lyrics: {
      lrc: null,
      plain: null,
      translationLrc: null,
      title: input.title,
    },
    texts,
    times: [],
    translator: input.translator,
    song: input.song,
    warn: input.warn,
  })
  const out = built.map(({ sourceIndex: _drop, ...line }): OutputLine => line)
  return {
    status: 'aligned',
    lines: out,
    confidence: TRANSCRIPT_CONFIDENCE,
    durationMs: input.durationMs,
  }
}
