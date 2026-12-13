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

describe('language detection', () => {
  test('romaji is Japanese, English and Spanish stay themselves', () => {
    expect(
      detectLanguage([
        'Kimi no koe ga kikoeru kara',
        'Boku wa arukidasu yo',
        'Sekai ga owaru made soba ni iru',
      ])
    ).toBe('ja-romaji')
    expect(
      detectLanguage(['I will never let you go', 'Take a break and breathe'])
    ).toBe('en')
    expect(
      detectLanguage([
        'No lo es, toma un descanso',
        'Yo te quiero y tú lo sabes',
      ])
    ).toBe('es')
    expect(detectLanguage(['夜に駆ける'])).toBe('ja')
  })
})

describe('translation validator', () => {
  test('rejects empty and source-equal lines of another language', () => {
    expect(
      isValidTranslation('Take a break now', 'Take a break now!', 'es', 'en')
    ).toBe(false)
    expect(isValidTranslation('Take a break now', '', 'es', 'en')).toBe(false)
    expect(
      isValidTranslation('Take a break now', 'Tómate un descanso', 'es', 'en')
    ).toBe(true)
    expect(
      isValidTranslation('Kimi no koe', 'kimi no koe', 'en', 'ja-romaji')
    ).toBe(false)
  })
  test('interjections, single words and empty sources are fine', () => {
    expect(isValidTranslation('Oh oh oh', 'Oh oh oh', 'es', 'en')).toBe(true)
    expect(isValidTranslation('Animal!', 'Animal', 'es', 'en')).toBe(true)
    expect(isValidTranslation('', '', 'es', 'en')).toBe(true)
  })
})

describe('translateIndices without silent fallback', () => {
  const lyrics = { lrc: null, plain: null, translationLrc: null, title: 't' }
  const failing = {
    translate: async () => {
      throw new GeminiRateLimitError('limit', 429)
    },
  }

  test('a failed Gemini translation stores nothing and reports the typed error', async () => {
    const errors: Error[] = []
    const out = await translateIndices(
      [0, 1],
      ['no lo es', 'take a break'],
      [],
      lyrics,
      'en',
      ['es', 'en'],
      null,
      { song: failing, onError: (e) => errors.push(e) }
    ) // prettier-ignore
    expect(out.es?.size).toBe(0)
    expect(errors[0]).toBeInstanceOf(GeminiRateLimitError)
  })

  test('romaji gets both es and en requested (never copied as English)', async () => {
    const asked: string[][] = []
    const song = {
      translate: async (l: string[], _s: string, targets: string[]) => {
        asked.push(targets)
        return Object.fromEntries(
          targets.map((t) => [t, l.map((x) => `${t}:${x}`)])
        )
      },
    }
    const out = await translateIndices(
      [0],
      ['kimi no koe'],
      [],
      lyrics,
      'ja-romaji',
      ['es', 'en'],
      null,
      { song }
    ) // prettier-ignore
    expect(asked).toEqual([['es', 'en']])
    expect(out.en?.get(0)).toBe('en:kimi no koe')
  })

  test('machine output equal to the source is dropped', async () => {
    const out = await translateIndices(
      [0],
      ['take a break now'],
      [],
      lyrics,
      'en',
      ['es'],
      { translate: async (l) => l }
    ) // prettier-ignore
    expect(out.es?.has(0)).toBe(false)
  })
})
