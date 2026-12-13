/**
 * @module lyric-aligner/translate/gemini-types
 * Contracts of the Gemini song translator.
 */
import type { JsonCache } from './cached.js'
import type { SongInfo } from './gemini-prompt.js'

/** Whole-song translator: per target, one text per source line. */
export interface SongTranslator {
  translate(
    lines: string[],
    src: string,
    targets: string[],
    info?: SongInfo
  ): Promise<Record<string, string[]>>
  /** Call cap and requests issued by this process so far. */
  limits?(): { cap: number; used: number }
}

/** The slice of the SDK client used here (injectable in tests). */
export interface ModelsClient {
  models: { generateContent(params: Record<string, unknown>): Promise<unknown> }
}

export interface GeminiTranslateOptions {
  env?: Record<string, string | undefined>
  client?: (key: string) => ModelsClient
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  cache?: JsonCache
  onUsage?: (usage: { prompt: number; output: number }) => void
}

export interface Answer {
  text?: string
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
}
