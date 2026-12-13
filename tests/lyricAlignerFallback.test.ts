import { describe, expect, test } from 'bun:test'
import { parseArgs } from '../scripts/lyrics-translate-args.js'
import { GeminiRateLimitError } from '../src/libs/lyric-aligner/asr/gemini-errors.js'
import {
  fallbackAllowed,
  makeTranslator,
} from '../src/libs/lyric-aligner/asr/select.js'
import { loadConfig } from '../src/libs/lyric-aligner/config.js'
import type { CutRow } from '../src/libs/lyric-aligner/db/store.js'
import { repairMissing } from '../src/libs/lyric-aligner/translate/missing.js'
import { repairNeed } from '../src/libs/lyric-aligner/translate/repair.js'

describe('no silent LibreTranslate fallback', () => {
  const config = loadConfig({ DATABASE_URL: 'postgres://x' })
  test('with a Gemini translator the machine translator is off by default', () => {
    expect(makeTranslator(config, { hasSong: true })).toBeNull()
    expect(
      makeTranslator(config, { hasSong: true, allowFallback: true })
    ).not.toBeNull()
    expect(makeTranslator(config)).not.toBeNull()
  })
  test('flag or LYRICS_TRANSLATE_FALLBACK enables it', () => {
    expect(fallbackAllowed({}, false)).toBe(false)
    expect(fallbackAllowed({}, true)).toBe(true)
    expect(
      fallbackAllowed({ LYRICS_TRANSLATE_FALLBACK: 'libretranslate' })
    ).toBe(true)
  })
})
