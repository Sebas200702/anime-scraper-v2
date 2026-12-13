/**
 * @module lyric-aligner/translate/cut
 * Translations of a cut: stored source lines follow `sourceIndex`, the rest
 * go through machine translation, once per source line (a repeated chorus
 * costs one call) and every occurrence inherits the result.
 */
import { parseLrc } from '../lrc.js'
import type { LrcLine, LyricsRecord, Translator } from '../types.js'
import type { SongInfo, SongTranslator } from './gemini-translate.js'

/** `zh` (Han, no kana), `en` (plain ascii) or null when unclear. */
export function scriptLang(text: string): 'zh' | 'en' | null {
  const chars = [...text]
  const han = chars.filter((c) => c >= '一' && c <= '鿿').length
  const kana = chars.filter((c) => c >= '぀' && c <= 'ヿ').length
  const letters = chars.filter((c) => /\p{L}/u.test(c))
  if (han && !kana && han >= letters.length * 0.6) return 'zh'
  const ascii = letters.filter((c) => c.charCodeAt(0) < 128).length
  if (letters.length > 0 && ascii / letters.length >= 0.9) return 'en'
  return null
}

/** Translation text nearest in time to each source line, or null. */
export function pairTranslation(
  sourceTimes: number[],
  translation: LrcLine[],
  toleranceMs = 1500
): (string | null)[] {
  return sourceTimes.map((stamp) => {
    let best: LrcLine | undefined
    for (const line of translation) {
      if (
        !best ||
        Math.abs(line.timeMs - stamp) < Math.abs(best.timeMs - stamp)
      )
        best = line
    }
    return best && Math.abs(best.timeMs - stamp) <= toleranceMs
      ? best.text
      : null
  })
}

type ByIndex = Record<string, Map<number, string>>

function storedByIndex(
  lyrics: LyricsRecord,
  times: number[],
  indices: number[]
): ByIndex {
  if (!lyrics.translationLrc || times.length === 0) return {}
  const paired = pairTranslation(
    indices.map((i) => times[i] as number),
    parseLrc(lyrics.translationLrc)
  )
  const out: ByIndex = {}
  indices.forEach((index, n) => {
    const text = paired[n]
    const code = text ? scriptLang(text) : null
    if (text && code) (out[code] ??= new Map()).set(index, text)
  })
  return out
}

/** Optional whole-song (Gemini) translation tried before `translator`. */
export interface SongOptions {
  song?: SongTranslator | null
  info?: SongInfo
  warn?: (message: string) => void
}

/** `{ target or 'translation': {sourceIndex: text} }` for unique `indices`. */
export async function translateIndices(
  indices: number[],
  texts: string[],
  times: number[],
  lyrics: LyricsRecord,
  lang: string,
  targets: string[],
  translator: Translator | null,
  options: SongOptions = {}
): Promise<ByIndex> {
  const unique = [...new Set(indices)].sort((a, b) => a - b)
  const stored = storedByIndex(lyrics, times, unique)
  const out: ByIndex = {}
  if (stored.zh) out.translation = stored.zh
  const wanted = targets.filter((target) => target !== lang)
  const results = new Map<string, Map<number, string>>()
  for (const target of wanted) {
    const result = new Map(target === 'en' ? (stored.en ?? []) : [])
    for (const i of unique) {
      if (
        target === 'en' &&
        !result.has(i) &&
        scriptLang(texts[i] as string) === 'en'
      ) {
        result.set(i, texts[i] as string) // already readable, nothing to translate
      }
    }
    results.set(target, result)
  }
  const missing = (target: string) =>
    unique.filter((i) => !results.get(target)?.has(i))
  const needed = wanted.filter((target) => missing(target).length > 0)
  if (needed.length > 0 && options.song) {
    try {
      const whole = await options.song.translate(
        texts,
        lang,
        needed,
        options.info
      )
      for (const target of needed) {
        for (const i of missing(target)) {
          const text = whole[target]?.[i]
          if (text) results.get(target)?.set(i, text)
        }
      }
    } catch (error) {
      options.warn?.(`Gemini translation failed: ${(error as Error).message}`)
    }
  }
  for (const target of wanted) {
    const result = results.get(target) as Map<number, string>
    const todo = missing(target)
    if (todo.length > 0 && translator) {
      const done = await translator.translate(
        todo.map((i) => texts[i] as string),
        lang,
        target
      )
      todo.forEach((i, n) => result.set(i, done[n] as string))
    }
    out[target] = result
  }
  return out
}
