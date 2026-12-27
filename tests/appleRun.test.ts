import { describe, expect, test } from 'bun:test'
import { type AppleTarget, runApple } from '../src/libs/music/apple/run.js'
import type { MusicMetaProcessorResult } from '../src/processors/musicMeta.js'
import { track } from './appleFixtures.js'

const target = (
  musicId: number,
  extra: Partial<AppleTarget> = {}
): AppleTarget => ({
  musicId,
  title: `Song ${musicId}`,
  appleId: String(musicId),
  url: `https://music.apple.com/jp/album/x/1?i=${musicId}`,
  album: null,
  duration: null,
  releaseDate: null,
  ...extra,
})

const setup = (targets: AppleTarget[], marked: Record<string, string> = {}) => {
  const saved: MusicMetaProcessorResult[] = []
  let marks = marked
  const asked: string[] = []
  const deps = {
    targets: async () => targets,
    save: async (rows: MusicMetaProcessorResult[]) => void saved.push(...rows),
    get: async (url: string) => {
      const ids = new URL(url).searchParams.get('id')?.split(',') ?? []
      asked.push(...ids)
      return {
        results: ids.filter((id) => Number(id) < 100).map((id) => track(+id)),
      }
    },
    marks: {
      get: async () => marks,
      set: async (next: Record<string, string>) => {
        marks = next
      },
    },
    now: () => new Date('2026-12-26T00:00:00Z'),
  }
  return { deps, saved, asked, marks: () => marks }
}

describe('apple run', () => {
  test('counts only empty columns, saves found songs, dates the misses', async () => {
    const t = setup([target(1, { album: 'Kept' }), target(2), target(200)])
    const { report, matches } = await runApple(t.deps, { dry: false })
    expect(report).toEqual({
      asked: 3,
      found: 2,
      missing: 1,
      recentMisses: 0,
      skipped: 0,
      filled: { album: 1, duration: 2, releaseDate: 2 },
    })
    expect(t.saved.map((r) => r.musicId)).toEqual([1, 2])
    expect(t.saved[0]?.durationSeconds).toBe(90)
    expect(t.marks()).toEqual({ '200': '2026-12-26T00:00:00.000Z' })
    expect(matches[0]).toMatchObject({
      title: 'Song 1',
      appleTitle: 'Song 1',
      album: 'Album 1',
    })
  })

  test('a dry run writes neither rows nor marks', async () => {
    const t = setup([target(1), target(200)])
    const { report } = await runApple(t.deps, { dry: true })
    expect(report.found).toBe(1)
    expect(t.saved).toEqual([])
    expect(t.marks()).toEqual({})
  })

  test('skips a miss for 180 days, then asks again', async () => {
    const t = setup([target(200), target(201)], {
      '200': '2026-11-01T00:00:00.000Z',
      '201': '2026-01-01T00:00:00.000Z',
    })
    const { report } = await runApple(t.deps, { dry: false })
    expect(t.asked).toEqual(['201'])
    expect(report.recentMisses).toBe(1)
  })

  test('limit applies after the recent misses are set aside', async () => {
    const t = setup([target(200), target(1), target(2)], {
      '200': '2026-11-01T00:00:00.000Z',
    })
    const { report } = await runApple(t.deps, { dry: true, limit: 1 })
    expect(report.asked).toBe(1)
    expect(t.asked).toEqual(['1'])
  })

  test('leaves skipped songs alone: not asked, saved or marked', async () => {
    const t = setup([target(1), target(2)])
    const { report } = await runApple(t.deps, { dry: false, skip: [2] })
    expect(t.asked).toEqual(['1'])
    expect(report.skipped).toBe(1)
    expect(t.marks()).toEqual({})
  })
})
