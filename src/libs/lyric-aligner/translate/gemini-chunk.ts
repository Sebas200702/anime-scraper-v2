/**
 * @module lyric-aligner/translate/gemini-chunk
 * One Gemini request for a chunk of lines: structured JSON answer, one retry
 * when the answer is invalid or leaves lines untranslated, and an optional
 * fallback model tried once when the primary model is rate limited.
 */
import type { GuardCall } from '../asr/gemini-call.js'
import { GeminiRateLimitError } from '../asr/gemini-errors.js'
import { type SongInfo, buildPrompt, responseSchema } from './gemini-prompt.js'
import type { Answer, ModelsClient } from './gemini-types.js'
import { TranslationInvalid, parseAnswer } from './gemini-validate.js'
import { isValidTranslation } from './valid.js'

export interface ChunkAskerOptions {
  guarded: <T>(request: () => Promise<T>, call?: GuardCall) => Promise<T>
  model: string
  /** Tried once, with its own quota, when `model` is rate limited. */
  fallbackModel?: string
  thinking: Record<string, unknown>
  onUsage?: (usage: { prompt: number; output: number }) => void
}

/** Indices of `lines` whose text for `target` is empty or untranslated. */
function untranslated(
  lines: string[],
  texts: string[] | undefined,
  target: string,
  src: string
): number[] {
  return lines.flatMap((line, n) =>
    isValidTranslation(line, texts?.[n], target, src) ? [] : [n]
  )
}

/** Build `ask(client, lines, first, src, targets, info)` for one run. */
export function createChunkAsker(options: ChunkAskerOptions) {
  const { guarded, model, fallbackModel, thinking } = options
  const send = (
    client: ModelsClient,
    useModel: string,
    contents: string,
    targets: string[],
    call?: GuardCall
  ) =>
    guarded(
      () =>
        client.models.generateContent({
          model: useModel,
          contents,
          config: {
            temperature: 0.3,
            ...thinking,
            responseMimeType: 'application/json',
            responseSchema: responseSchema(targets),
          },
        }),
      call
    ) as Promise<Answer>

  return async function ask(
    client: ModelsClient,
    lines: string[],
    first: number,
    src: string,
    targets: string[],
    info: SongInfo
  ): Promise<Record<string, string[]>> {
    let problem: string | undefined
    for (let attempt = 0; ; attempt++) {
      const contents = buildPrompt(lines, first, src, targets, info, problem)
      let answer: Answer
      try {
        answer = await send(
          client,
          model,
          contents,
          targets,
          fallbackModel ? { retries: 0 } : undefined
        ) // prettier-ignore
      } catch (error) {
        if (!fallbackModel || !(error instanceof GeminiRateLimitError))
          throw error
        answer = await send(client, fallbackModel, contents, targets, {
          ignoreCooldown: true,
        })
      }
      options.onUsage?.({
        prompt: answer.usageMetadata?.promptTokenCount ?? 0,
        output: answer.usageMetadata?.candidatesTokenCount ?? 0,
      })
      let parsed: Record<string, string[]> | undefined
      try {
        parsed = parseAnswer(answer.text, lines, first, targets)
      } catch (error) {
        if (!(error instanceof TranslationInvalid)) throw error
        problem = error.message
        if (attempt === 1) throw error
        continue
      }
      const bad = targets.flatMap((target) =>
        untranslated(lines, parsed?.[target], target, src).map((n) => first + n)
      )
      if (bad.length === 0 || attempt === 1) return parsed
      problem = `lines ${[...new Set(bad)].join(', ')} are empty or identical to the source: translate them`
    }
  }
}
