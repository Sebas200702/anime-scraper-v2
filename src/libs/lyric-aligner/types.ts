/**
 * @module lyric-aligner/types
 * Plain data carriers shared across the lyric alignment pipeline.
 */

/** One ASR word with times in seconds. */
export interface TranscriptWord {
  text: string
  start: number
  end: number
}

/** A lyric line parsed from LRC (time in ms). */
export interface LrcLine {
  timeMs: number
  text: string
}

/** A comparison unit: a word, a digit run or one CJK character. */
export interface Unit {
  raw: string
  norm: string
  /** Seconds; only set for ASR units. */
  start: number
  end: number
  /** Lyric line index; only set for lyric units. */
  line: number
}

/** Per-word timing inside an output line (`LyricCutLine.words`). */
export interface WordTiming {
  text: string
  startMs: number
  endMs: number
}

/** An aligned line before translations (`sourceIndex` kept). */
export interface AlignedLine {
  timeMs: number
  endMs?: number
  text: string
  sourceIndex: number
  confidence?: number
  words?: WordTiming[]
  uncertain?: boolean
}

/** Result of the global aligner. */
export interface GlobalAlignment {
  lines: AlignedLine[]
  confidence: number
  /** Set of source line indices present in the cut. */
  cutWindow: number[]
  durationMs: number
  /** Share of ASR units explained by the lyrics. */
  explained: number
}

/** `LyricCutLine` JSON as stored in `music_lyric_cut.lines` (repo B schema). */
export interface OutputLine {
  timeMs: number
  text: string
  endMs?: number
  sourceIndex?: number
  confidence?: number
  romaji?: string
  es?: string
  en?: string
  translation?: string
  words?: WordTiming[]
}

/** Lyrics of a track as stored in `music_lyrics`. */
export interface LyricsRecord {
  lrc: string | null
  plain: string | null
  translationLrc: string | null
  title: string | null
}

/** One cut row being processed. */
export interface Job {
  id: number
  musicId: number
  cutKey: string
  attempts: number
}

export type CutStatus = 'pending' | 'aligned' | 'plain' | 'failed'

/** What a finished cut writes back. */
export interface Outcome {
  status: CutStatus
  lines: OutputLine[]
  confidence: number | null
  durationMs: number | null
  error?: string | null
}

/** An ASR backend. */
export interface Transcriber {
  readonly name: 'whispercpp' | 'gemini'
  /** True when a larger model is configured for a second pass. */
  readonly canEscalate: boolean
  transcribe(
    wav: string,
    language: string,
    prompt: string,
    large?: boolean
  ): Promise<TranscriptWord[]>
}

/** Machine translation of lines between two language codes. */
export interface Translator {
  translate(lines: string[], src: string, dst: string): Promise<string[]>
}
