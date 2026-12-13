import { describe, expect, test } from 'bun:test'
import { processCut } from '../src/libs/lyric-aligner/pipeline.js'
import { sing } from './lyricAlignerFixtures.js'
import { deps, gemini, job, w } from './lyricAlignerTranscriptHarness.js'

describe('gap fill', () => {
  // lines 0-1 sung, then an unrelated stretch, then lines 4-5
  const sung = (order: number[]) => sing(order, 0.3).words
  const extraWords = Array.from({ length: 6 }, (_, i) =>
    w(`zzq${i}p`, 20 + i * 0.4)
  )
  const words = [
    ...sung([0, 1]),
    ...extraWords,
    ...sung([4, 5]).map((x) => ({
      ...x,
      start: x.start + 30,
      end: x.end + 30,
    })),
  ]

  test('a sung stretch no lyric explains shows the transcript text', async () => {
    const res = await processCut(job, deps({}, [gemini(words)]))
    expect(res.source).toBe('lyrics')
    const texts = res.outcome.lines.map((l) => l.text)
    expect(texts.some((t) => t.includes('zzq0p'))).toBe(true)
    const gap = res.outcome.lines.find((l) => l.text.includes('zzq0p'))
    expect(gap && 'sourceIndex' in gap).toBe(false)
    expect(gap?.es).toBe(`es:${gap?.text}`)
    expect(
      res.outcome.lines.filter((l) => l.sourceIndex !== undefined)
    ).toHaveLength(4)
    const times = res.outcome.lines.map((l) => l.timeMs)
    expect([...times].sort((a, b) => a - b)).toEqual(times)
  })

  test('never leaves the gap out', async () => {
    const res = await processCut(
      job,
      deps({ transcriptLyrics: 'never' }, [gemini(words)])
    )
    expect(res.outcome.lines.some((l) => l.text.includes('zzq0p'))).toBe(false)
  })

  test('a gap line matching a lyric line between neighbours uses it', async () => {
    const gapLine = sing([2], 0).words.map((x) => ({
      ...x,
      start: x.start + 10,
      end: x.end + 10,
    }))
    const all = [
      ...sung([0, 1]),
      ...gapLine.slice(0, 0),
      ...sung([3]).map((x) => ({ ...x, start: x.start + 20, end: x.end + 20 })),
    ]
    const res = await processCut(job, deps({}, [gemini([...all, ...gapLine])]))
    const idx = res.outcome.lines.map((l) => l.sourceIndex)
    expect(idx).toContain(2)
  })
})
