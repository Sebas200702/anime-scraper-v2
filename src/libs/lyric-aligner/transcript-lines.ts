/**
 * @module lyric-aligner/transcript-lines
 * Lines built from the ASR transcript itself (pure). Used when the stored
 * lyrics do not match the audio: the displayed text is then what was sung.
 */
import { splitUnits } from './tokens.js'
import type { AlignedLine, TranscriptWord, WordTiming } from './types.js'

/** `auto` falls back to the transcript only when the lyrics explain < 50%. */
export type TranscriptLyricsMode = 'auto' | 'never' | 'always'

export const TRANSCRIPT_LYRICS_MODES: TranscriptLyricsMode[] = [
  'auto',
  'never',
  'always',
]
/** Below this share of ASR units explained, the lyric source is wrong. */
export const LOW_EXPLAINED = 0.5
/** Confidence stored for lines taken from the transcript. */
export const TRANSCRIPT_CONFIDENCE = 0.5

const PAUSE_S = 1
/** A one-word line needs a longer silence to stand alone. */
const LONE_PAUSE_S = 2
const MAX_UNITS = 14
const MAX_LINE_S = 8
const BREAK = /[.!?。！？、,，;；]$/

/** Whether the transcript should replace the lyric text for this song. */
export function useTranscriptLyrics(
  mode: TranscriptLyricsMode,
  explained: number
): boolean {
  if (mode === 'always') return true
  return mode === 'auto' && explained < LOW_EXPLAINED
}

const CJK_EDGE = /[぀-ヿ㐀-鿿]/

/** Words joined by spaces, except between two CJK characters. */
function joinWords(words: TranscriptWord[]): string {
  return words.reduce((text, { text: raw }) => {
    const word = raw.trim()
    if (!text) return word
    const glue = CJK_EDGE.test(text.slice(-1)) && CJK_EDGE.test(word[0] ?? '')
    return glue ? text + word : `${text} ${word}`
  }, '')
}

/** Split ASR words into display lines by pauses, punctuation and length. */
export function transcriptLines(words: TranscriptWord[]): AlignedLine[] {
  const lines: AlignedLine[] = []
  let current: TranscriptWord[] = []
  let units = 0
  const flush = () => {
    if (current.length === 0) return
    const first = current[0] as TranscriptWord
    const last = current[current.length - 1] as TranscriptWord
    const timings: WordTiming[] = current.map((w) => ({
      text: w.text,
      startMs: Math.round(w.start * 1000),
      endMs: Math.round(w.end * 1000),
    }))
    lines.push({
      timeMs: Math.round(first.start * 1000),
      endMs: Math.round(last.end * 1000),
      text: joinWords(current),
      sourceIndex: lines.length,
      confidence: TRANSCRIPT_CONFIDENCE,
      words: timings,
    })
    current = []
    units = 0
  }
  for (const word of words) {
    const prev = current[current.length - 1]
    if (prev) {
      const silence = word.start - prev.end
      const pause = silence >= (units < 2 ? LONE_PAUSE_S : PAUSE_S)
      const long = word.end - (current[0] as TranscriptWord).start > MAX_LINE_S
      if (pause || BREAK.test(prev.text) || units >= MAX_UNITS || long) flush()
    }
    current.push(word)
    units += Math.max(1, splitUnits(word.text).length)
  }
  flush()
  return lines
}
