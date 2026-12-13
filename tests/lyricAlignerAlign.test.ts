import { describe, expect, test } from 'bun:test'
import { alignGlobal } from '../src/libs/lyric-aligner/align-global.js'
import {
  fold,
  similarity,
  splitUnits,
} from '../src/libs/lyric-aligner/tokens.js'
import { LRC_MS, LYRICS, sing } from './lyricAlignerFixtures.js'

describe('alignGlobal', () => {
  test('reordered, repeated cut keeps sourceIndex and audio order', () => {
    const order = [2, 3, 0, 1, 2, 3]
    const { words, starts, end } = sing(order)
    const result = alignGlobal(LYRICS, LRC_MS, words, Math.round(end * 1000))
    expect(result.lines.map((x) => x.sourceIndex)).toEqual(order)
    expect(result.cutWindow).toEqual([0, 1, 2, 3])
    const times = result.lines.map((x) => x.timeMs)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    result.lines.forEach((line, i) => {
      expect(Math.abs(line.timeMs / 1000 - (starts[i] as number))).toBeLessThan(
        0.5
      )
      expect(line.endMs as number).toBeGreaterThan(line.timeMs)
    })
    expect(result.confidence).toBeGreaterThanOrEqual(0.9)
    expect(result.lines[0]?.words).toHaveLength(7)
  })

  test('monotonic full-length example uses the LRC prior', () => {
    const order = LYRICS.map((_, i) => i)
    const { words, starts, end } = sing(order, 2)
    const lrc = starts.map((s) => Math.round(s * 1000))
    const result = alignGlobal(LYRICS, lrc, words, Math.round(end * 1000))
    expect(result.lines.map((x) => x.sourceIndex)).toEqual(order)
    expect(result.cutWindow).toEqual(order)
    result.lines.forEach((line, i) => {
      expect(Math.abs(line.timeMs / 1000 - (starts[i] as number))).toBeLessThan(
        0.5
      )
    })
  })

  test('misheard words still match', () => {
    const { words, end } = sing([0, 1])
    words[1] = { ...(words[1] as (typeof words)[0]), text: ' downn' }
    words[3] = { ...(words[3] as (typeof words)[0]), text: ' emptee' }
    const result = alignGlobal(LYRICS, LRC_MS, words, Math.round(end * 1000))
    expect(result.lines.map((x) => x.sourceIndex)).toEqual([0, 1])
  })

  test('total failure: garbage ASR is low confidence and unmatched', () => {
    const junk = 'zxq plorf vint mubble krax jolt wibble snerf quo blat'.split(
      ' '
    )
    const words = [...junk, ...junk, ...junk].map((w, i) => ({
      text: ` ${w}`,
      start: i * 0.5,
      end: i * 0.5 + 0.4,
    })) // prettier-ignore
    const result = alignGlobal(LYRICS, LRC_MS, words, 20_000)
    expect(result.confidence).toBeLessThan(0.55)
    expect(result.cutWindow.length).toBeLessThan(3)
  })

  test('empty inputs give no lines', () => {
    expect(alignGlobal(LYRICS, [], [], 1000).lines).toEqual([])
    expect(
      alignGlobal([], [], [{ text: 'a', start: 0, end: 1 }], 1000).lines
    ).toEqual([])
  })

  test('uncertain line between neighbours', () => {
    const { words } = sing([0, 2])
    const shifted = words.map((w, i) =>
      i >= 6 ? { ...w, start: w.start + 4, end: w.end + 4 } : w
    )
    const strict = alignGlobal(LYRICS, LRC_MS, shifted, 30_000)
    const loose = alignGlobal(LYRICS, LRC_MS, shifted, 30_000, true)
    expect(strict.lines.map((x) => x.sourceIndex)).toEqual([0, 2])
    expect(loose.lines.map((x) => x.sourceIndex)).toEqual([0, 1, 2])
    expect(loose.lines[1]?.uncertain).toBe(true)
  })
})

describe('tokens', () => {
  test('units: CJK one by one, words whole, folds sounds', () => {
    expect(splitUnits("夜に don't, ok")).toEqual(['夜', 'に', "don't", 'ok'])
    expect(fold('Night')).toBe('nit')
    expect(fold('ヨル')).toBe('よる')
  })

  test('similarity: equal 1, single chars exact, fuzzy ratio', () => {
    expect(similarity('abc', 'abc')).toBe(1)
    expect(similarity('a', 'b')).toBe(0)
    expect(similarity('downn', 'down')).toBeGreaterThan(0.7)
    expect(similarity('', 'x')).toBe(0)
  })
})
