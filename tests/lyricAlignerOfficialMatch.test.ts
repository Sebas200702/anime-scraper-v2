import { describe, expect, test } from 'bun:test'
import { fillGaps } from '../src/libs/lyric-aligner/gap-fill.js'
import {
  OFFICIAL_CONFIDENCE,
  OFFICIAL_MATCH_THRESHOLD,
  lineSimilarity,
  phoneticKey,
} from '../src/libs/lyric-aligner/official-match.js'
import type {
  AlignedLine,
  TranscriptWord,
} from '../src/libs/lyric-aligner/types.js'

const said = (text: string, start: number): TranscriptWord[] =>
  text.split(' ').map((t, i) => ({
    text: ` ${t}`,
    start: start + i * 0.4,
    end: start + i * 0.4 + 0.35,
  }))

describe('line similarity', () => {
  test('a misheard line still scores above the threshold', () => {
    const score = lineSimilarity('I’ll take it far.', 'I’d take the fall')
    expect(score).toBeGreaterThanOrEqual(OFFICIAL_MATCH_THRESHOLD)
  })

  test('identical text up to case and punctuation is 1', () => {
    expect(lineSimilarity('Oh, YEAH!', 'oh yeah')).toBe(1)
  })

  test('unrelated lines score below the threshold', () => {
    const pairs = [
      [
        'Nobody got you the way I do',
        'Whatever demons you’re fighting through',
      ],
      ['If ever', 'There ain’t no kind of line'],
      ['take it far', 'When you go dark and the nights get so cold'],
    ] as const
    for (const [a, b] of pairs)
      expect(lineSimilarity(a, b)).toBeLessThan(OFFICIAL_MATCH_THRESHOLD)
  })

  test('phonetic key folds near-homophones', () => {
    expect(phoneticKey('far')).toBe(phoneticKey('fall'))
    expect(phoneticKey('Take the')).toBe(phoneticKey('take duh'))
  })

  test('japanese lines compare by character', () => {
    expect(lineSimilarity('塞いだ過ちが', '塞いだ過ちを')).toBeGreaterThan(0.6)
    expect(lineSimilarity('塞いだ過ちが', '全く違う歌詞です')).toBeLessThan(0.3)
  })
})

describe('gap fill prefers the official line', () => {
  const texts = [
    'credit line',
    'I’d take the fall',
    'I got you covered when there’s no one at all',
    'Oh yeah, and I’d stay through the night',
    'Nobody got you the way I do',
  ]
  const aligned = (timeMs: number, sourceIndex: number): AlignedLine => ({
    timeMs,
    endMs: timeMs + 2000,
    text: texts[sourceIndex] as string,
    sourceIndex,
    confidence: 1,
  })

  test('uses an unused official line near the neighbours', () => {
    const lines = [aligned(0, 4), aligned(20000, 2)]
    const words = said('I’ll take it far', 10)
    const { lines: out, extra } = fillGaps(lines, texts, words)
    const hit = out.find((l) => l.timeMs === 10000)
    expect(hit?.text).toBe('I’d take the fall')
    expect(hit?.sourceIndex).toBe(1)
    expect(hit?.confidence).toBe(OFFICIAL_CONFIDENCE)
    expect(extra).toEqual([])
    expect(hit?.words).toHaveLength(4)
    expect(hit?.words?.[0]?.startMs).toBe(10000)
  })

  test('keeps the transcript text when no official line is similar', () => {
    const lines = [aligned(0, 4), aligned(20000, 2)]
    const words = said('zzq0p zzq1p zzq2p zzq3p', 10)
    const { lines: out, extra } = fillGaps(lines, texts, words)
    expect(extra).toHaveLength(1)
    const gap = out.find((l) => l.timeMs === 10000)
    expect(gap?.sourceIndex).toBe(texts.length)
    expect(gap?.confidence).toBeLessThanOrEqual(0.5)
  })

  test('an official line already aligned is not reused', () => {
    const lines = [aligned(0, 1), aligned(20000, 2)]
    const words = said('I’ll take it far', 10)
    const { lines: out } = fillGaps(lines, texts, words)
    expect(out.filter((l) => l.sourceIndex === 1)).toHaveLength(1)
  })
})
