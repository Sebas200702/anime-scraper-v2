/**
 * @module lyric-aligner/asr/replay
 * Transcriber that replays a saved transcript (JSON array of words): lets a
 * cut be re-aligned or re-translated without another Gemini call.
 */
import { readFileSync } from 'node:fs'
import type { Transcriber, TranscriptWord } from '../types.js'

/** Read `[{text,start,end}]` from `path`; throws on a malformed file. */
export function readTranscript(path: string): TranscriptWord[] {
  const data = JSON.parse(readFileSync(path, 'utf8')) as unknown
  const ok =
    Array.isArray(data) &&
    data.every(
      (w) =>
        typeof w?.text === 'string' &&
        Number.isFinite(w.start) &&
        Number.isFinite(w.end)
    )
  if (!ok) throw new Error(`invalid transcript file: ${path}`)
  return data as TranscriptWord[]
}

/** Engine named `gemini` that returns `words` without any request. */
export function createReplay(words: TranscriptWord[]): Transcriber {
  return { name: 'gemini', canEscalate: false, transcribe: async () => words }
}
