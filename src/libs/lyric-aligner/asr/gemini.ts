/**
 * @module lyric-aligner/asr/gemini
 * Gemini transcription backend using the official `@google/genai` SDK
 * (Interactions API, model `gemini-3.5-transcribe`, word timestamps).
 *
 * The audio goes bare and inline (custom vocabulary disables word
 * timestamps per the docs). Calls go through the shared guard
 * (`gemini-call.ts`): 429/503 back off and end in `GeminiRateLimitError`.
 */
import { GoogleGenAI } from '@google/genai'
import type { Transcriber } from '../types.js'
import { createCallGuard } from './gemini-call.js'
import { encodeAudio } from './gemini-encode.js'
import {
  GeminiError,
  GeminiRateLimitError,
  GeminiUnavailable,
} from './gemini-errors.js'
import { readGeminiKey, redact } from './gemini-key.js'
import { parseGeminiWords, usageTokens } from './gemini-parse.js'

export const DEFAULT_MODEL = 'gemini-3.5-transcribe'

/** The slice of the SDK client this module uses (injectable in tests). */
export interface InteractionsClient {
  interactions: { create(params: Record<string, unknown>): Promise<unknown> }
}

export interface GeminiOptions {
  env?: Record<string, string | undefined>
  client?: (key: string) => InteractionsClient
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  /** Replaces the ffmpeg step: returns bytes and mime type of the audio. */
  encode?: (wav: string) => Promise<{ data: Uint8Array; mime: string }>
  onUsage?: (usage: Record<string, number>) => void
}

export { resetGeminiState } from './gemini-call.js'

/** True when a key is configured. */
export function geminiAvailable(env = process.env): boolean {
  return readGeminiKey(env).length > 0
}

/** Create the Gemini transcriber (throws `GeminiUnavailable` on use). */
export function createGemini(options: GeminiOptions = {}): Transcriber {
  const env = options.env ?? process.env
  const guarded = createCallGuard({ ...options, env })
  const model = env.GEMINI_MODEL || DEFAULT_MODEL
  const makeClient =
    options.client ??
    ((apiKey: string) =>
      new GoogleGenAI({
        apiKey,
        httpOptions: { apiVersion: 'v1beta' },
      }) as unknown as InteractionsClient)

  return {
    name: 'gemini',
    canEscalate: false,
    async transcribe(wav) {
      const key = readGeminiKey(env)
      if (!key) throw new GeminiUnavailable('no Gemini API key configured')
      try {
        const { data, mime } = await (options.encode ?? encodeAudio)(wav)
        const client = makeClient(key)
        const payload = (await guarded(() =>
          client.interactions.create({
            model,
            input: [
              {
                type: 'audio',
                mime_type: mime,
                data: Buffer.from(data).toString('base64'),
              },
            ],
            generation_config: {
              transcription_config: {
                mode: { type: 'verbatim', timestamp_granularities: ['word'] },
              },
            },
          })
        )) as Parameters<typeof parseGeminiWords>[0]
        options.onUsage?.(usageTokens(payload))
        const words = parseGeminiWords(payload)
        if (words.length === 0)
          throw new GeminiError('Gemini returned no word timestamps')
        return words
      } catch (error) {
        if (error instanceof GeminiUnavailable) throw error
        if (error instanceof GeminiRateLimitError) {
          error.message = redact(error.message, key)
          throw error
        }
        const status = error instanceof GeminiError ? error.status : undefined
        throw new GeminiError(redact((error as Error).message, key), status)
      }
    },
  }
}
export {
  GeminiError,
  GeminiRateLimitError,
  GeminiUnavailable,
} from './gemini-errors.js'
