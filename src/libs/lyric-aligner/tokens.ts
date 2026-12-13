/**
 * @module lyric-aligner/tokens
 * Unit tokenization and fuzzy similarity shared by the global aligner (pure).
 *
 * A unit is a latin/hangul word, a digit run, or ONE CJK/kana character, so
 * lyrics and ASR output compare the same way whatever the script.
 */
import type { TranscriptWord, Unit } from './types.js'

const FOLDS: [string, string][] = [
  ['ph', 'f'],
  ['ck', 'k'],
  ['ght', 't'],
  ['ee', 'i'],
  ['ea', 'i'],
  ['ou', 'u'],
  ['gh', ''],
]
const CJK = /[぀-ヿ㐀-鿿ｦ-ﾟ]/
const ALNUM = /[\p{L}\p{N}]/u
const ASCII_WORD = /^[a-z0-9]+$/

/** Lowercase, drop punctuation, katakana to hiragana, fold latin sounds. */
export function fold(text: string): string {
  const base = text.normalize('NFKC').toLowerCase().replaceAll('’', "'")
  let word = ''
  for (let char of base) {
    if (char >= 'ァ' && char <= 'ヶ') {
      char = String.fromCodePoint((char.codePointAt(0) ?? 0) - 0x60)
    }
    if (ALNUM.test(char)) word += char
  }
  if (ASCII_WORD.test(word)) {
    for (const [from, to] of FOLDS) word = word.replaceAll(from, to)
  }
  return word
}

/** Raw units of `text`: CJK chars one by one, other words whole. */
export function splitUnits(text: string): string[] {
  const units: string[] = []
  let buffer = ''
  for (const char of text) {
    if (CJK.test(char)) {
      if (buffer) units.push(buffer)
      buffer = ''
      units.push(char)
    } else if (ALNUM.test(char) || ((char === "'" || char === '’') && buffer)) {
      buffer += char
    } else if (buffer) {
      units.push(buffer)
      buffer = ''
    }
  }
  if (buffer) units.push(buffer)
  return units.filter((unit) => fold(unit))
}

/** Lyric units for every line, tagged with the line index. */
export function lyricUnits(lines: string[]): Unit[] {
  return lines.flatMap((text, line) =>
    splitUnits(text).map((raw) => ({
      raw,
      norm: fold(raw),
      start: 0,
      end: 0,
      line,
    }))
  )
}

/** ASR words as units; a multi-unit word shares its time evenly. */
export function asrUnits(words: TranscriptWord[]): Unit[] {
  const out: Unit[] = []
  for (const word of words) {
    const parts = splitUnits(word.text)
    const span = (word.end - word.start) / parts.length
    parts.forEach((raw, index) => {
      out.push({
        raw,
        norm: fold(raw),
        start: word.start + index * span,
        end: word.start + (index + 1) * span,
        line: -1,
      })
    })
  }
  return out
}

/** Indel ratio in [0, 1] (same measure as rapidfuzz `fuzz.ratio` / 100). */
function indelRatio(a: string, b: string): number {
  const x = Array.from(a)
  const y = Array.from(b)
  let prev = new Array<number>(y.length + 1).fill(0)
  for (let i = 1; i <= x.length; i++) {
    const row = new Array<number>(y.length + 1).fill(0)
    for (let j = 1; j <= y.length; j++) {
      row[j] =
        x[i - 1] === y[j - 1]
          ? (prev[j - 1] ?? 0) + 1
          : Math.max(prev[j] ?? 0, row[j - 1] ?? 0)
    }
    prev = row
  }
  const lcs = prev[y.length] ?? 0
  return (2 * lcs) / (x.length + y.length)
}

const CACHE = new Map<string, number>()

/** 1.0 for equal units; fuzzy ratio for words; exact only for single chars. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0
  if (a === b) return 1
  if (a.length === 1 || b.length === 1) return 0
  const key = `${a}\u0000${b}`
  const hit = CACHE.get(key)
  if (hit !== undefined) return hit
  if (CACHE.size > 200_000) CACHE.clear()
  const value = indelRatio(a, b)
  CACHE.set(key, value)
  return value
}
