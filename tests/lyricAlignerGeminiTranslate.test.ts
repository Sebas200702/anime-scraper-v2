import { beforeEach, describe, expect, test } from 'bun:test'
import { resetGeminiState } from '../src/libs/lyric-aligner/asr/gemini-call.js'
import {
  GeminiError,
  GeminiUnavailable,
} from '../src/libs/lyric-aligner/asr/gemini-errors.js'
import { openJsonCache } from '../src/libs/lyric-aligner/translate/cached.js'
import {
  CHUNK_LINES,
  type ModelsClient,
  createGeminiTranslator,
} from '../src/libs/lyric-aligner/translate/gemini-translate.js'
import { consistent } from '../src/libs/lyric-aligner/translate/gemini-validate.js'
import {
  KEY,
  type Params,
  env,
  fake,
} from './lyricAlignerGeminiTranslateHarness.js'

beforeEach(() => resetGeminiState())

describe('gemini song translator', () => {
  test('one request per song with context, schema and low temperature', async () => {
    const f = fake()
    const usage: unknown[] = []
    const t = createGeminiTranslator({
      env,
      client: f.make,
      sleep: async () => {},
      onUsage: (u) => usage.push(u),
    }) // prettier-ignore
    const out = await t.translate(['a', 'b', 'c'], 'ja', ['es', 'en'], {
      title: 'Song X',
    })
    expect(out).toEqual({
      es: ['es:a', 'es:b', 'es:c'],
      en: ['en:a', 'en:b', 'en:c'],
    })
    expect(f.calls).toHaveLength(1)
    const [call] = f.calls as [Params]
    expect(call.model).toBe('gemini-3.8-flash')
    expect(call.config.temperature).toBe(0.3)
    expect(call.config.responseMimeType).toBe('application/json')
    expect(call.contents).toContain('Title: Song X')
    expect(call.contents).toContain('Source language: Japanese')
    expect(call.contents).toContain('1. a')
    expect(usage).toEqual([{ prompt: 10, output: 5 }])
  })

  test('model override, skipped source language and chunks of 60', async () => {
    const f = fake()
    const t = createGeminiTranslator({
      env: { ...env, GEMINI_TRANSLATE_MODEL: 'gemini-x' },
      client: f.make,
      sleep: async () => {},
    }) // prettier-ignore
    const lines = Array.from({ length: CHUNK_LINES * 2 + 1 }, (_, i) => `l${i}`)
    const out = await t.translate(lines, 'en', ['es', 'en'])
    expect(Object.keys(out)).toEqual(['es'])
    expect(out.es).toHaveLength(lines.length)
    expect(f.calls).toHaveLength(3)
    expect(f.calls[0]?.model).toBe('gemini-x')
    expect(f.calls[2]?.contents).toContain(
      `${CHUNK_LINES * 2 + 1}. l${CHUNK_LINES * 2}`
    )
  })

  test('invalid answer is retried once with the problem described', async () => {
    const f = fake((p, n) =>
      n === 1
        ? '[{"i":1,"es":"x"}]'
        : JSON.stringify([
            { i: 1, es: 'ok' },
            { i: 2, es: 'ok2' },
          ])
    ) // prettier-ignore
    const t = createGeminiTranslator({
      env,
      client: f.make,
      sleep: async () => {},
    })
    expect(await t.translate(['a', 'b'], 'en', ['es'])).toEqual({
      es: ['ok', 'ok2'],
    })
    expect(f.calls[1]?.contents).toContain('expected 2 entries but got 1')
  })

  test('two invalid answers throw; leftover script is invalid', async () => {
    const f = fake(() => JSON.stringify([{ i: 1, es: 'さよなら' }]))
    const t = createGeminiTranslator({
      env,
      client: f.make,
      sleep: async () => {},
    })
    await expect(t.translate(['bye'], 'en', ['es'])).rejects.toThrow(
      'source-language script'
    )
    expect(f.calls).toHaveLength(2)
  })

  test('an interjection kept as is and non-empty lines are accepted', async () => {
    const f = fake(() => JSON.stringify([{ i: 1, es: 'ラララ' }]))
    const t = createGeminiTranslator({
      env,
      client: f.make,
      sleep: async () => {},
    })
    expect(await t.translate(['ラララ'], 'ja', ['es'])).toEqual({
      es: ['ラララ'],
    })
  })

  test('cache avoids a second call; another model misses', async () => {
    const f = fake()
    const cache = openJsonCache()
    const make = (e = env) =>
      createGeminiTranslator({
        env: e,
        client: f.make,
        sleep: async () => {},
        cache,
      })
    await make().translate(['a'], 'ja', ['es'])
    await make().translate(['a'], 'ja', ['es'])
    expect(f.calls).toHaveLength(1)
    await make({ ...env, GEMINI_TRANSLATE_MODEL: 'other' }).translate(
      ['a'],
      'ja',
      ['es']
    )
    expect(f.calls).toHaveLength(2)
  })

  test('repeated lines share one translation', () => {
    expect(consistent(['la', 'x', 'La'], ['1', '2', '3'])).toEqual([
      '1',
      '2',
      '1',
    ])
  })

  test('no key and a spent call cap are GeminiUnavailable', async () => {
    const f = fake()
    const none = createGeminiTranslator({
      env: { GEMINI_API_KEY_FILE: '/nonexistent' },
      client: f.make,
    })
    await expect(none.translate(['a'], 'ja', ['es'])).rejects.toBeInstanceOf(
      GeminiUnavailable
    )
    const capped = createGeminiTranslator({
      env: { ...env, GEMINI_MAX_CALLS: '0' },
      client: f.make,
      sleep: async () => {},
    }) // prettier-ignore
    await expect(capped.translate(['a'], 'ja', ['es'])).rejects.toBeInstanceOf(
      GeminiUnavailable
    )
  })

  test('a failing request error never leaks the key', async () => {
    const client: ModelsClient = {
      models: {
        generateContent: async () => {
          throw Object.assign(new Error(`bad ${KEY}`), { status: 400 })
        },
      },
    } // prettier-ignore
    const t = createGeminiTranslator({
      env,
      client: () => client,
      sleep: async () => {},
    })
    const error = await t.translate(['a'], 'ja', ['es']).catch((e) => e)
    expect(error).toBeInstanceOf(GeminiError)
    expect(String(error.message)).not.toContain(KEY)
  })
})
