import { beforeEach, describe, expect, test } from 'bun:test'
import {
  GeminiError,
  GeminiRateLimitError,
  resetGeminiState,
} from '../src/libs/lyric-aligner/asr/gemini.js'
import {
  ApiError,
  KEY,
  RESPONSE,
  harness,
} from './lyricAlignerGeminiHarness.js'

beforeEach(resetGeminiState)

describe('gemini backend (mocked SDK)', () => {
  test('success: request shape, words in seconds, usage tokens', async () => {
    const h = harness(() => RESPONSE)
    const words = await h.transcriber.transcribe('a.wav', 'ja', '')
    expect(words).toEqual([
      { text: 'hello', start: 0.1, end: 0.5 },
      { text: 'world', start: 0.6, end: 1 },
    ])
    expect(h.usage).toEqual([
      { total_input_tokens: 120, total_output_tokens: 30 },
    ])
    const req = h.requests[0] as Record<string, any>
    expect(req.model).toBe('gemini-3.5-transcribe')
    expect(req.input[0]).toMatchObject({
      type: 'audio',
      mime_type: 'audio/mp3',
      data: 'AQID',
    })
    expect(req.generation_config.transcription_config.mode).toEqual({
      type: 'verbatim',
      timestamp_granularities: ['word'],
    })
  })

  test('429 then success retries with backoff', async () => {
    const h = harness((n) => (n === 0 ? new ApiError(429) : RESPONSE))
    expect(await h.transcriber.transcribe('a.wav', '', '')).toHaveLength(2)
    expect(h.calls()).toBe(2)
    expect(h.sleeps).toEqual([30_000])
  })

  test('503 exhausts after four attempts as a typed, redacted rate-limit error', async () => {
    const h = harness(() => new ApiError(503, `down ${KEY}`))
    const error = await h.transcriber
      .transcribe('a.wav', '', '')
      .catch((e: Error) => e)
    expect(error).toBeInstanceOf(GeminiRateLimitError)
    expect((error as GeminiError).status).toBe(503)
    expect(h.calls()).toBe(4)
    expect(h.sleeps).toEqual([30_000, 60_000, 120_000])
    expect((error as Error).message).not.toContain(KEY)
  })

  test('4xx other than 429 is not retried', async () => {
    const h = harness(() => new ApiError(401, `bad key ${KEY}`))
    const error = await h.transcriber
      .transcribe('a.wav', '', '')
      .catch((e: Error) => e)
    expect(h.calls()).toBe(1)
    expect((error as GeminiError).message).toBe(
      'Gemini request failed: HTTP 401'
    )
  })
})
