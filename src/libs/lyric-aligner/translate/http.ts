/**
 * @module lyric-aligner/translate/http
 * LibreTranslate-compatible HTTP translator, pivoting through English.
 *
 * Mirrors the AniDev web app (`lyrics-translation/libre-translate.ts`): many
 * installs lack a direct ja to es model, so non-English sources reach Spanish
 * via English. A length-mismatched answer is retried once as one joined text.
 */
import type { Translator } from '../types.js'

const PIVOT = 'en'

/** Create a translator for the server at `baseUrl`. */
export function createHttpTranslator(
  baseUrl: string,
  apiKey = '',
  fetcher: typeof fetch = fetch,
  timeoutS = 30
): Translator {
  const url = `${baseUrl.replace(/\/+$/, '')}/translate`
  const post = async (q: string | string[], source: string, target: string) => {
    const body: Record<string, unknown> = { q, source, target, format: 'text' }
    if (apiKey) body.api_key = apiKey
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutS * 1000),
    })
    if (!response.ok) throw new Error(`translation HTTP ${response.status}`)
    return ((await response.json()) as { translatedText?: unknown })
      .translatedText
  }
  const once = async (lines: string[], src: string, dst: string) => {
    const answer = await post(lines, src, dst)
    if (Array.isArray(answer) && answer.length === lines.length)
      return answer.map(String)
    const joined = await post(lines.join('\n'), src, dst)
    const split = typeof joined === 'string' ? joined.split('\n') : []
    if (split.length !== lines.length) {
      throw new Error('translation answer does not match the request')
    }
    return split
  }
  return {
    async translate(lines, src, dst) {
      if (lines.length === 0) return []
      if (dst === 'es' && src !== PIVOT && src !== 'es') {
        return once(await once(lines, src, PIVOT), PIVOT, dst)
      }
      return once(lines, src, dst)
    },
  }
}
