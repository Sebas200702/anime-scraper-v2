/**
 * @module lyric-aligner/translate/gemini-translate
 * Whole-song translation with Gemini (`generateContent`, structured JSON
 * output). The model sees the song as one text (chunks of at most 60 lines),
 * so choruses and context stay consistent. Calls go through the shared quota
 * guard of `asr/gemini-call.ts`; results are cached by (model, language pair,
 * source lines) and only when every line is a real translation.
 * `GEMINI_TRANSLATE_MODEL_FALLBACK` is tried once when the primary model is
 * rate limited.
 */
import { createHash } from 'node:crypto'
import { GoogleGenAI } from '@google/genai'
import { createCallGuard, geminiCallUsage } from '../asr/gemini-call.js'
import { GeminiUnavailable } from '../asr/gemini-errors.js'
import { readGeminiKey, redact } from '../asr/gemini-key.js'
import { createChunkAsker } from './gemini-chunk.js'
import type { SongInfo } from './gemini-prompt.js'
import type {
  GeminiTranslateOptions,
  ModelsClient,
  SongTranslator,
} from './gemini-types.js'
import { consistent } from './gemini-validate.js'
import { isValidTranslation } from './valid.js'

export const DEFAULT_TRANSLATE_MODEL = 'gemini-3.8-flash'
export const CHUNK_LINES = 60
export type {
  GeminiTranslateOptions,
  ModelsClient,
  SongTranslator,
} from './gemini-types.js'
export type { SongInfo } from './gemini-prompt.js'

/** Create the Gemini song translator. */
export function createGeminiTranslator(
  options: GeminiTranslateOptions = {}
): SongTranslator {
  const env = options.env ?? process.env
  const guarded = createCallGuard({ ...options, env })
  const model = env.GEMINI_TRANSLATE_MODEL || DEFAULT_TRANSLATE_MODEL
  const level = (env.GEMINI_TRANSLATE_THINKING ?? 'low').toUpperCase()
  const thinking =
    level === 'DEFAULT' ? {} : { thinkingConfig: { thinkingLevel: level } }
  const makeClient =
    options.client ??
    ((apiKey: string) => new GoogleGenAI({ apiKey }) as unknown as ModelsClient)

  const askChunk = createChunkAsker({
    guarded,
    model,
    fallbackModel: env.GEMINI_TRANSLATE_MODEL_FALLBACK || undefined,
    thinking,
    onUsage: options.onUsage,
  })

  /** Worst planned calls of one cut: chunks x (ask + re-ask) x fallback. */
  const plannedCalls = (count: number) =>
    Math.ceil(count / CHUNK_LINES) *
    2 *
    (env.GEMINI_TRANSLATE_MODEL_FALLBACK ? 2 : 1)

  return {
    limits: () => geminiCallUsage(env),
    async translate(lines, src, targets, info = {}) {
      const wanted = targets.filter((target) => target !== src)
      const out: Record<string, string[]> = {}
      const keyOf = (target: string) =>
        `gemini:${createHash('sha1')
          .update(`${model}|${src}>${target}|${lines.join('\n')}`)
          .digest('hex')}`
      const missing: string[] = []
      for (const target of wanted) {
        const hit = options.cache?.get(keyOf(target))
        const parsed = hit ? (JSON.parse(hit) as string[]) : null
        // a cached copy that is not a real translation is never reused
        const usable =
          parsed?.length === lines.length &&
          lines.every((line, n) =>
            isValidTranslation(line, parsed[n], target, src)
          )
        if (usable) out[target] = parsed as string[]
        else missing.push(target)
      }
      if (missing.length === 0 || lines.length === 0) return out
      const key = readGeminiKey(env)
      if (!key) throw new GeminiUnavailable('no Gemini API key configured')
      const { cap } = geminiCallUsage(env)
      const planned = plannedCalls(lines.length)
      if (cap < planned)
        throw new GeminiUnavailable(
          `Gemini call cap ${cap} is smaller than the calls planned for this cut (${planned})`
        )
      const client = makeClient(key)
      const fresh: Record<string, string[]> = Object.fromEntries(
        missing.map((target) => [target, [] as string[]])
      )
      try {
        for (let at = 0; at < lines.length; at += CHUNK_LINES) {
          const part = await askChunk(
            client,
            lines.slice(at, at + CHUNK_LINES),
            at + 1,
            src,
            missing,
            info
          )
          for (const target of missing)
            fresh[target]?.push(...(part[target] ?? [])) // prettier-ignore
        }
      } catch (error) {
        if (error instanceof Error) error.message = redact(error.message, key)
        throw error
      }
      for (const target of missing) {
        const raw = consistent(lines, fresh[target] ?? [])
        // untranslated lines stay empty (absent) and are not cached
        const texts = raw.map((text, n) =>
          isValidTranslation(lines[n] as string, text, target, src) ? text : ''
        )
        out[target] = texts
        if (texts.every((text, n) => text === raw[n]))
          options.cache?.set(keyOf(target), JSON.stringify(texts))
      }
      return out
    },
  }
}
