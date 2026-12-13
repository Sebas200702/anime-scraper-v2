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

/** True when the LibreTranslate fallback was explicitly enabled. */
export function fallbackAllowed(
  env: Record<string, string | undefined> = process.env,
  flag = false
): boolean {
  return flag || env.LYRICS_TRANSLATE_FALLBACK === 'libretranslate'
}

/**
 * Cached LibreTranslate-compatible translator at `LYRICS_TRANSLATION_URL`.
 * With a Gemini song translator it is NOT returned (null) unless the
 * fallback was explicitly allowed: a failed Gemini translation stays absent
 * instead of being replaced by poor machine output.
 */
export function makeTranslator(
  config: AlignerConfig,
  options: { hasSong?: boolean; allowFallback?: boolean } = {}
): Translator | null {
  if (options.hasSong && !options.allowFallback) return null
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
