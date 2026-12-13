/**
 * @module lyric-aligner/translate/gemini-translate
 * Whole-song translation with Gemini (`generateContent`, structured JSON
 * output). The model sees the song as one text (chunks of at most 60 lines),
 * so choruses and context stay consistent. Calls go through the shared quota
 * guard (`GEMINI_MAX_CALLS`, `GEMINI_MIN_INTERVAL_S`); results are cached by
 * (model, language pair, source lines).
 */
import { createHash } from 'node:crypto'
import { GoogleGenAI } from '@google/genai'
import { createCallGuard } from '../asr/gemini-call.js'
import { GeminiUnavailable } from '../asr/gemini-errors.js'
import { readGeminiKey, redact } from '../asr/gemini-key.js'
import { type SongInfo, buildPrompt, responseSchema } from './gemini-prompt.js'
import type {
  Answer,
  GeminiTranslateOptions,
  ModelsClient,
  SongTranslator,
} from './gemini-types.js'
import {
  TranslationInvalid,
  consistent,
  parseAnswer,
} from './gemini-validate.js'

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

  const askChunk = async (
    client: ModelsClient,
    lines: string[],
    first: number,
    src: string,
    targets: string[],
    info: SongInfo
  ) => {
    let problem: string | undefined
    for (let attempt = 0; ; attempt++) {
      const answer = (await guarded(() =>
        client.models.generateContent({
          model,
          contents: buildPrompt(lines, first, src, targets, info, problem),
          config: {
            temperature: 0.3,
            ...thinking,
            responseMimeType: 'application/json',
            responseSchema: responseSchema(targets),
          },
        })
      )) as Answer
      const usage = answer.usageMetadata
      options.onUsage?.({
        prompt: usage?.promptTokenCount ?? 0,
        output: usage?.candidatesTokenCount ?? 0,
      })
      try {
        return parseAnswer(answer.text, lines, first, targets)
      } catch (error) {
        if (!(error instanceof TranslationInvalid)) throw error
        problem = error.message
        if (attempt === 1) throw error
      }
    }
  }

  return {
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
        if (parsed?.length === lines.length) out[target] = parsed
        else missing.push(target)
      }
      if (missing.length === 0 || lines.length === 0) return out
      const key = readGeminiKey(env)
      if (!key) throw new GeminiUnavailable('no Gemini API key configured')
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
        const texts = consistent(lines, fresh[target] ?? [])
        out[target] = texts
        options.cache?.set(keyOf(target), JSON.stringify(texts))
      }
      return out
    },
  }
}
