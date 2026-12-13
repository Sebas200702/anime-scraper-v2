import { beforeEach, describe, expect, test } from 'bun:test'
import { resetGeminiState } from '../src/libs/lyric-aligner/asr/gemini-call.js'
import { GeminiRateLimitError } from '../src/libs/lyric-aligner/asr/gemini-errors.js'
import { detectLanguage } from '../src/libs/lyric-aligner/language.js'
import { openJsonCache } from '../src/libs/lyric-aligner/translate/cached.js'
import { translateIndices } from '../src/libs/lyric-aligner/translate/cut.js'
import {
  type ModelsClient,
  createGeminiTranslator,
} from '../src/libs/lyric-aligner/translate/gemini-translate.js'
import { isValidTranslation } from '../src/libs/lyric-aligner/translate/valid.js'
import { env, fake } from './lyricAlignerGeminiTranslateHarness.js'

beforeEach(resetGeminiState)
const sleep = async () => {}

describe('gemini translator with the validator', () => {
  test('an invalid cached entry is ignored and re-requested', async () => {
    const f = fake()
    const cache = openJsonCache()
    const t = createGeminiTranslator({ env, client: f.make, sleep, cache })
    const lines = ['hello there my friend']
    await t.translate(lines, 'en', ['es'])
    expect(f.calls).toHaveLength(1)
    // poison the cache with the source text
    const poisoned = openJsonCache()
    const t2 = createGeminiTranslator({
      env,
      client: f.make,
      sleep,
      cache: {
        get: () => JSON.stringify(lines),
        set: poisoned.set,
      },
    })
    const out = await t2.translate(lines, 'en', ['es'])
    expect(f.calls).toHaveLength(2)
    expect(out.es).toEqual(['es:hello there my friend'])
  })

  test('source-equal answers are redone once, then left absent and uncached', async () => {
    const same = fake((p) => {
      const rows = [...p.contents.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({
        i: Number(m[1]),
        es: m[2],
      }))
      return JSON.stringify(rows)
    })
    const cache = openJsonCache()
    const t = createGeminiTranslator({ env, client: same.make, sleep, cache })
    const out = await t.translate(['see you on the other side'], 'en', ['es'])
    expect(same.calls).toHaveLength(2)
    expect(same.calls[1]?.contents).toContain('identical to the source')
    expect(out.es).toEqual([''])
    const again = await t.translate(['see you on the other side'], 'en', ['es'])
    expect(same.calls).toHaveLength(4)
    expect(again.es).toEqual([''])
  })

  test('fallback model is tried once when the primary is rate limited', async () => {
    const models: string[] = []
    const client: ModelsClient = {
      models: {
        async generateContent(params) {
          const p = params as { model: string; contents: string }
          models.push(p.model)
          if (p.model === 'primary')
            throw Object.assign(new Error('quota'), { status: 429 })
          const rows = [...p.contents.matchAll(/^(\d+)\. (.*)$/gm)].map(
            (m) => ({
              i: Number(m[1]),
              es: `es ${m[2]}`,
            })
          )
          return { text: JSON.stringify(rows) }
        },
      },
    }
    const t = createGeminiTranslator({
      env: {
        ...env,
        GEMINI_TRANSLATE_MODEL: 'primary',
        GEMINI_TRANSLATE_MODEL_FALLBACK: 'backup',
      },
      client: () => client,
      sleep,
    })
    const out = await t.translate(['good night'], 'en', ['es'])
    expect(models).toEqual(['primary', 'backup'])
    expect(out.es).toEqual(['es good night'])
  })

  test('without a fallback model a 429 ends as GeminiRateLimitError', async () => {
    const client: ModelsClient = {
      models: {
        generateContent: async () => {
          throw Object.assign(new Error('quota'), { status: 429 })
        },
      },
    }
    const t = createGeminiTranslator({ env, client: () => client, sleep })
    await expect(t.translate(['a b'], 'en', ['es'])).rejects.toBeInstanceOf(
      GeminiRateLimitError
    )
  })
})
