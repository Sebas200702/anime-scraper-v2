/**
 * @module lyric-aligner/asr/select
 * Pick the ASR engines and the translator from the configuration.
 */
import type { AlignerConfig, EngineChoice } from '../config.js'
import { createCachedTranslator } from '../translate/cached.js'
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
