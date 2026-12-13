/**
 * @module lyric-aligner/lrc
 * LRC / plain lyric parsing, `cut_key` parsing, language detection and
 * the status decision (all pure).
 */
import type { CutStatus, LrcLine } from './types.js'

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

/** Parse LRC into time-sorted lines; metadata tags and blank lines drop. */
export function parseLrc(text: string): LrcLine[] {
  const lines: LrcLine[] = []
  for (const raw of text.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(STAMP)]
    if (stamps.length === 0) continue
    const body = raw.replace(STAMP, '').trim()
    if (!body) continue
    for (const [, minutes, seconds, fraction] of stamps) {
      const ms = fraction ? Number(fraction.padEnd(3, '0').slice(0, 3)) : 0
      const total = (Number(minutes) * 60 + Number(seconds)) * 1000 + ms
      lines.push({ timeMs: total, text: body })
    }
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs)
}

/** Split plain lyrics into non-empty stripped lines. */
export function parsePlain(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

/** Source text lines and their LRC times (empty times when only plain). */
export function sourceLines(lyrics: {
  lrc: string | null
  plain: string | null
}): { texts: string[]; times: number[] } {
  if (lyrics.lrc) {
    const parsed = parseLrc(lyrics.lrc)
    if (parsed.length > 0) {
      return {
        texts: parsed.map((line) => line.text),
        times: parsed.map((line) => line.timeMs),
      }
    }
  }
  return { texts: parsePlain(lyrics.plain ?? ''), times: [] }
}

/** Only `version:<id>` cuts are supported by this worker. */
export function parseCutKey(cutKey: string): { versionId: number } | null {
  const match = /^version:(\d+)$/.exec(cutKey)
  return match?.[1] ? { versionId: Number(match[1]) } : null
}

/** `ja` (default), `ko` or `en` from the dominant script. */
export function detectLanguage(lines: string[]): 'ja' | 'ko' | 'en' {
  let kana = 0
  let hangul = 0
  let latin = 0
  for (const char of lines.join('')) {
    if (/[぀-ヿ㐀-鿿]/.test(char)) kana++
    else if (/[가-힯ᄀ-ᇿ]/.test(char)) hangul++
    else if (/\p{Script=Latin}/u.test(char)) latin++
  }
  if (hangul > kana && hangul >= latin) return 'ko'
  if (latin > kana * 2 && latin > hangul) return 'en'
  return 'ja'
}

/** `aligned` only when confident and enough lines were placed. */
export function decideStatus(
  confidence: number,
  matched: number,
  threshold: number,
  minMatched: number
): CutStatus {
  return confidence >= threshold && matched >= minMatched ? 'aligned' : 'plain'
}
