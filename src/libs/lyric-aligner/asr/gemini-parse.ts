/**
 * @module lyric-aligner/asr/gemini-parse
 * Parse a Gemini transcription response into words and token usage (pure).
 */
import type { TranscriptWord } from '../types.js'

interface Annotation {
  type?: string
  text?: string
  start_offset?: unknown
  end_offset?: unknown
}
interface Payload {
  steps?: { content?: { annotations?: Annotation[] }[] }[]
  usage?: Record<string, unknown>
  usageMetadata?: Record<string, unknown>
}

/** `"0.100s"` or a number to seconds; `null` when unparseable. */
export function seconds(value: unknown): number | null {
  const text =
    typeof value === 'string' ? value.trim().replace(/s$/, '') : value
  const parsed =
    typeof text === 'number' ? text : Number.parseFloat(String(text))
  return Number.isFinite(parsed) ? parsed : null
}

/** `word_info` annotations of every step, in order. */
export function parseGeminiWords(payload: Payload): TranscriptWord[] {
  const words: TranscriptWord[] = []
  for (const step of payload.steps ?? []) {
    for (const content of step.content ?? []) {
      for (const note of content.annotations ?? []) {
        if (note.type !== 'word_info' || typeof note.text !== 'string') continue
        const start = seconds(note.start_offset)
        const end = seconds(note.end_offset)
        const text = note.text.trim()
        if (!text || start === null) continue
        words.push({ text, start, end: Math.max(start, end ?? start) })
      }
    }
  }
  return words
}

/** Any integer `*token*` counters of the usage block (shape varies). */
export function usageTokens(payload: Payload): Record<string, number> {
  const block = payload.usage ?? payload.usageMetadata ?? {}
  const out: Record<string, number> = {}
  for (const [name, value] of Object.entries(block)) {
    if (name.includes('oken') && Number.isInteger(value))
      out[name] = value as number
  }
  return out
}
