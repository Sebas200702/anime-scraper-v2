import { beforeEach, describe, expect, test } from 'bun:test'
import {
  createCallGuard,
  resetGeminiState,
} from '../src/libs/lyric-aligner/asr/gemini-call.js'
import {
  GeminiRateLimitError,
  GeminiUnavailable,
} from '../src/libs/lyric-aligner/asr/gemini-errors.js'
import { retryAfterMs } from '../src/libs/lyric-aligner/asr/gemini-retry.js'

beforeEach(resetGeminiState)

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly headers?: Record<string, string>
  ) {
    super('http')
  }
}

/** Guard on a fake clock: `sleep` advances time. */
function clock(env: Record<string, string> = {}) {
  let t = 1_000_000
  const sleeps: number[] = []
  const options = {
    env,
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms)
      t += ms
    },
  }
  return { sleeps, guard: () => createCallGuard(options), now: () => t }
}

describe('shared gemini guard', () => {
  test('spaces calls by GEMINI_MIN_INTERVAL_S (default 8 s) across guards', async () => {
    const c = clock()
    await c.guard()(async () => 1)
    await c.guard()(async () => 2)
    expect(c.sleeps).toEqual([8000])
  })

  test('the call cap is shared by every guard', async () => {
    const c = clock({ GEMINI_MAX_CALLS: '2', GEMINI_MIN_INTERVAL_S: '0' })
    await c.guard()(async () => 1)
    await c.guard()(async () => 2)
    await expect(c.guard()(async () => 3)).rejects.toBeInstanceOf(
      GeminiUnavailable
    )
  })

  test('429 backs off 30 s, 60 s, 120 s, then GeminiRateLimitError', async () => {
    const c = clock({ GEMINI_MIN_INTERVAL_S: '0' })
    let calls = 0
    const error = await c
      .guard()(async () => {
        calls++
        throw new HttpError(429)
      })
      .catch((e) => e)
    expect(error).toBeInstanceOf(GeminiRateLimitError)
    expect(error.status).toBe(429)
    expect(calls).toBe(4)
    expect(c.sleeps).toEqual([30_000, 60_000, 120_000])
  })

  test('Retry-After wins over the default backoff', async () => {
    const c = clock({ GEMINI_MIN_INTERVAL_S: '0' })
    let calls = 0
    const out = await c.guard()(async () => {
      if (calls++ === 0) throw new HttpError(429, { 'retry-after': '7' })
      return 'ok'
    })
    expect(out).toBe('ok')
    expect(c.sleeps).toEqual([7000])
  })

  test('a 429 of one caller makes every other caller wait', async () => {
    const c = clock({ GEMINI_MIN_INTERVAL_S: '0' })
    await c
      .guard()(
        async () => {
          throw new HttpError(429)
        },
        { retries: 0 }
      )
      .catch(() => {})
    expect(c.sleeps).toEqual([])
    await c.guard()(async () => 'other caller')
    expect(c.sleeps).toEqual([30_000])
  })

  test('ignoreCooldown skips the shared wait', async () => {
    const c = clock({ GEMINI_MIN_INTERVAL_S: '0' })
    await c
      .guard()(
        async () => {
          throw new HttpError(429)
        },
        { retries: 0 }
      )
      .catch(() => {})
    await c.guard()(async () => 1, { ignoreCooldown: true })
    expect(c.sleeps).toEqual([])
  })

  test('Retry-After parses seconds, dates and body hints', () => {
    const now = () => Date.parse('2026-01-01T00:00:00Z')
    const headers = (value: string) => ({
      headers: new Headers({ 'retry-after': value }),
    })
    expect(retryAfterMs(headers('12'), now)).toBe(12_000)
    expect(retryAfterMs(headers('Thu, 01 Jan 2026 00:01:00 GMT'), now)).toBe(
      60_000
    )
    expect(retryAfterMs(new Error('{"retryDelay":"34s"}'), now)).toBe(34_000)
    expect(retryAfterMs(new Error('nothing'), now)).toBeUndefined()
  })
})
