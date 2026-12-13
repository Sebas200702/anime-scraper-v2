/**
 * @module lyric-aligner/asr/select
 * Pick the ASR engines and the translator from the configuration.
 */
import { join } from 'node:path'
import { CACHE_DIR } from '../config.js'
import type { AlignerConfig, EngineChoice } from '../config.js'
import { createCachedTranslator, openJsonCache } from '../translate/cached.js'
import {
  type GeminiTranslateOptions,
  type SongTranslator,
  createGeminiTranslator,
} from '../translate/gemini-translate.js'
import { createHttpTranslator } from '../translate/http.js'
import type { Transcriber, Translator } from '../types.js'
import { type GeminiOptions, createGemini, geminiAvailable } from './gemini.js'
import { createWhisperCpp } from './whisper-cpp.js'

/**
 * Ordered engines for `choice`: `auto` is whisper.cpp first, then Gemini
 * when a key exists; `gemini` alone needs a key.
 */
export function makeEngines(
  config: AlignerConfig,
  choice: EngineChoice,
  gemini: GeminiOptions = {}
): Transcriber[] {
  const hasKey = geminiAvailable(gemini.env)
  if (choice === 'gemini') {
    if (!hasKey)
      throw new Error('engine gemini selected but no Gemini API key found')
    return [createGemini(gemini)]
  }
  const local = createWhisperCpp(config)
  return choice === 'auto' && hasKey ? [local, createGemini(gemini)] : [local]
}

/** Cached LibreTranslate-compatible translator at `LYRICS_TRANSLATION_URL`. */
export function makeTranslator(config: AlignerConfig): Translator {
  return createCachedTranslator(
    createHttpTranslator(config.translateUrl, config.translateApiKey),
    config.translateCache || undefined
  )
}

/** Gemini whole-song translator, or null without a key or when disabled. */
export function makeSongTranslator(
  options: GeminiTranslateOptions = {}
): SongTranslator | null {
  const env = options.env ?? process.env
  if (env.LYRICS_TRANSLATE_ENGINE === 'libre' || !geminiAvailable(env))
    return null
  const cache = openJsonCache(
    env.GEMINI_TRANSLATE_CACHE_PATH ||
      join(CACHE_DIR, 'lyrics-translations-gemini.json')
  )
  return createGeminiTranslator({ cache, ...options, env })
}
