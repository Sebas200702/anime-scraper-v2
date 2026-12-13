/**
 * @module lyric-aligner/asr/gemini
 * Gemini transcription backend using the official `@google/genai` SDK
 * (Interactions API, model `gemini-3.5-transcribe`, word timestamps).
 *
 * The audio goes bare and inline (custom vocabulary disables word
 * timestamps per the docs). 429/5xx/network errors retry with backoff (max 3
 * retries); a per-process call cap and a minimum interval protect the quota.
 */
import { GoogleGenAI } from '@google/genai'
import type { Transcriber } from '../types.js'
import { encodeAudio } from './gemini-encode.js'
import { GeminiError, GeminiUnavailable } from './gemini-errors.js'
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

const state = { calls: 0, last: 0 }

/** Reset the shared call counter (tests). */
export function resetGeminiState(): void {
  state.calls = 0
  state.last = 0
}

/** True when a key is configured. */
export function geminiAvailable(env = process.env): boolean {
  return readGeminiKey(env).length > 0
}

/** Create the Gemini transcriber (throws `GeminiUnavailable` on use). */
export function createGemini(options: GeminiOptions = {}): Transcriber {
  const env = options.env ?? process.env
  const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms))
  const now = options.now ?? Date.now
  const read = (name: string, fallback: number) => {
    const value = Number(env[name])
    return env[name] && Number.isFinite(value) ? value : fallback
  }
  const maxCalls = read('GEMINI_MAX_CALLS', 200)
  const intervalMs = read('GEMINI_MIN_INTERVAL_S', 4) * 1000
  const model = env.GEMINI_MODEL || DEFAULT_MODEL
  const makeClient =
    options.client ??
    ((apiKey: string) =>
      new GoogleGenAI({
        apiKey,
        httpOptions: { apiVersion: 'v1beta' },
      }) as unknown as InteractionsClient)

  const throttle = async () => {
    if (state.calls >= maxCalls)
      throw new GeminiUnavailable('Gemini call cap reached')
    const wait = state.last + intervalMs - now()
    if (state.last && wait > 0) await sleep(wait)
    state.calls++
    state.last = now()
  }

  const call = async (
    client: InteractionsClient,
    body: Record<string, unknown>
  ) => {
    for (let attempt = 0; ; attempt++) {
      await throttle()
      try {
        return await client.interactions.create(body)
      } catch (error) {
        const status = (error as { status?: number }).status
        const retry = status === undefined || status === 429 || status >= 500
        if (!retry || attempt >= 3) {
          const label = status ? `HTTP ${status}` : (error as Error).name
          throw new GeminiError(`Gemini request failed: ${label}`, status)
        }
        await sleep(Math.min(2000 * 2 ** attempt, 30_000))
      }
    }
  }

  return {
    name: 'gemini',
    canEscalate: false,
    async transcribe(wav) {
      const key = readGeminiKey(env)
      if (!key) throw new GeminiUnavailable('no Gemini API key configured')
      try {
        const { data, mime } = await (options.encode ?? encodeAudio)(wav)
        const payload = (await call(makeClient(key), {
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
        })) as Parameters<typeof parseGeminiWords>[0]
        options.onUsage?.(usageTokens(payload))
        const words = parseGeminiWords(payload)
        if (words.length === 0)
          throw new GeminiError('Gemini returned no word timestamps')
        return words
      } catch (error) {
        if (error instanceof GeminiUnavailable) throw error
        const status = error instanceof GeminiError ? error.status : undefined
        throw new GeminiError(redact((error as Error).message, key), status)
      }
    },
  }
}
export { GeminiError, GeminiUnavailable } from './gemini-errors.js'
