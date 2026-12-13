import { beforeEach, describe, expect, test } from 'bun:test'
import { resetGeminiState } from '../src/libs/lyric-aligner/asr/gemini-call.js'
import { translateIndices } from '../src/libs/lyric-aligner/translate/cut.js'
import { createGeminiTranslator } from '../src/libs/lyric-aligner/translate/gemini-translate.js'
import { env, fake } from './lyricAlignerGeminiTranslateHarness.js'

beforeEach(() => resetGeminiState())

describe('translateIndices with a song translator', () => {
  const lyrics = {
    lrc: null,
    plain: null,
    translationLrc: '[00:01.00]没有人',
    title: 't',
  }
  const texts = ['one', 'two', 'three']

  test('Gemini replaces machine output; stored zh stays as translation', async () => {
    const f = fake()
    const song = createGeminiTranslator({
      env,
      client: f.make,
      sleep: async () => {},
    })
    let libre = 0
    const out = await translateIndices(
      [0, 2],
      texts,
      [1000, 2000, 3000],
      lyrics,
      'en',
      ['es', 'en'],
      {
        translate: async (l) => {
          libre++
          return l.map((x) => `libre:${x}`)
        },
      },
      { song }
    ) // prettier-ignore
    expect(out.es?.get(2)).toBe('es:three')
    expect(out.en).toBeUndefined()
    expect(out.translation?.get(0)).toBe('没有人')
    expect(libre).toBe(0)
  })

  test('one request covers both targets of a Japanese song', async () => {
    const f = fake()
    const song = createGeminiTranslator({
      env,
      client: f.make,
      sleep: async () => {},
    })
    const out = await translateIndices(
      [0, 1],
      ['あ', 'い'],
      [],
      lyrics,
      'ja',
      ['es', 'en'],
      null,
      { song }
    ) // prettier-ignore
    expect(f.calls).toHaveLength(1)
    expect(out.es?.get(1)).toBe('es:x')
    expect(out.en?.get(0)).toBe('en:x')
  })

  test('falls back to the machine translator when Gemini fails', async () => {
    const song = {
      translate: async () => {
        throw new Error('boom')
      },
    }
    const warnings: string[] = []
    const out = await translateIndices(
      [1],
      texts,
      [],
      lyrics,
      'ja',
      ['es'],
      { translate: async (l) => l.map((x) => `libre:${x}`) },
      { song, warn: (m) => warnings.push(m) }
    ) // prettier-ignore
    expect(out.es?.get(1)).toBe('libre:two')
    expect(warnings[0]).toContain('Gemini translation failed')
  })
})
