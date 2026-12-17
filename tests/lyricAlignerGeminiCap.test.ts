import { beforeEach, describe, expect, test } from 'bun:test'
import {
  DEFAULT_MAX_CALLS,
  resetGeminiState,
} from '../src/libs/lyric-aligner/asr/gemini-call.js'
import { GeminiUnavailable } from '../src/libs/lyric-aligner/asr/gemini-errors.js'
import {
  CHUNK_LINES,
  type ModelsClient,
  createGeminiTranslator,
} from '../src/libs/lyric-aligner/translate/gemini-translate.js'
import { env, fake } from './lyricAlignerGeminiTranslateHarness.js'

beforeEach(() => resetGeminiState())

const lines = (n: number) => Array.from({ length: n }, (_, i) => `l${i}`)
const failing = (status: number) => {
  const calls: number[] = []
  const client: ModelsClient = {
    models: {
      async generateContent() {
        calls.push(1)
        throw Object.assign(new Error('boom'), { status })
      },
    },
  }
  return { calls, make: () => client }
}

describe('gemini call cap', () => {
  test('retries of a failing request are real calls and the cap error names them', async () => {
    const f = failing(500)
    const t = createGeminiTranslator({
      env: { ...env, GEMINI_MAX_CALLS: '3' },
      client: f.make,
      sleep: async () => {},
    })
    const error = await t.translate(['a'], 'ja', ['es']).catch((e) => e)
    expect(error).toBeInstanceOf(GeminiUnavailable)
    expect(f.calls).toHaveLength(3)
    expect(error.message).toContain('3 calls issued')
    expect(error.message).toContain('HTTP 500')
    expect(t.limits?.()).toEqual({ cap: 3, used: 3 })
  })

  test('a cap smaller than the cut plan fails up front with zero calls', async () => {
    const f = fake()
    const t = createGeminiTranslator({
      env: { ...env, GEMINI_MAX_CALLS: '3' },
      client: f.make,
      sleep: async () => {},
    })
    const error = await t
      .translate(lines(CHUNK_LINES + 1), 'ja', ['es'])
      .catch((e) => e)
    expect(error).toBeInstanceOf(GeminiUnavailable)
    expect(error.message).toBe(
      'Gemini call cap 3 is smaller than the calls planned for this cut (4)'
    )
    expect(f.calls).toHaveLength(0)
  })

  test('a fallback model doubles the plan', async () => {
    const t = createGeminiTranslator({
      env: {
        ...env,
        GEMINI_MAX_CALLS: '3',
        GEMINI_TRANSLATE_MODEL_FALLBACK: 'm2',
      },
      client: fake().make,
      sleep: async () => {},
    })
    const error = await t.translate(['a'], 'ja', ['es']).catch((e) => e)
    expect(error.message).toContain('planned for this cut (4)')
  })

  test('the default cap covers a very long cut and counts only issued calls', async () => {
    expect(DEFAULT_MAX_CALLS).toBeGreaterThanOrEqual(40)
    const f = fake()
    const t = createGeminiTranslator({
      env,
      client: f.make,
      sleep: async () => {},
    })
    expect(t.limits?.()).toEqual({ cap: DEFAULT_MAX_CALLS, used: 0 })
    await t.translate(lines(CHUNK_LINES * 2), 'ja', ['es'])
    expect(t.limits?.()).toEqual({ cap: DEFAULT_MAX_CALLS, used: 2 })
    expect(f.calls).toHaveLength(2)
  })
})
