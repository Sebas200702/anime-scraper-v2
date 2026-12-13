import { describe, expect, test } from 'bun:test'
import {
  type Candidate,
  enqueuePopular,
  rankCandidates,
} from '../src/libs/lyric-aligner/db/enqueue.js'

const song = (
  musicId: number,
  popularityRank: number | null,
  members: number | null = null,
  existingStatus: string | null = null
): Candidate => ({
  musicId,
  versionId: musicId * 10,
  versionMusicId: musicId,
  popularityRank,
  members,
  existingStatus,
})

describe('rankCandidates', () => {
  test('never queues a cut whose version belongs to another song', () => {
    const junk = { ...song(1, 1), versionMusicId: 2 }
    const ranked = rankCandidates([junk, song(3, 9)], 10)
    expect(ranked.map((c) => c.musicId)).toEqual([3])
  })

  test('most popular anime first, unranked songs last', () => {
    const ranked = rankCandidates(
      [song(1, null), song(2, 50), song(3, 2), song(4, 7)],
      10
    )
    expect(ranked.map((c) => c.musicId)).toEqual([3, 4, 2, 1])
  })

  test('ties break by members then music id', () => {
    const ranked = rankCandidates(
      [song(9, 5, 100), song(8, 5, 900), song(7, 5, 900)],
      10
    )
    expect(ranked.map((c) => c.musicId)).toEqual([7, 8, 9])
  })

  test('skips songs that already have a row and applies the limit', () => {
    const ranked = rankCandidates(
      [song(1, 1, 0, 'pending'), song(2, 2), song(3, 3), song(4, 4)],
      2
    )
    expect(ranked.map((c) => c.musicId)).toEqual([2, 3])
  })
})

/** In-memory stand-in for `INSERT ... ON CONFLICT DO NOTHING`. */
function fakeDb(rows: Candidate[]) {
  const keys = new Set<string>()
  const writes: string[] = []
  return {
    writes,
    db: {
      candidates: async () =>
        rows.map((c) => ({
          ...c,
          existingStatus: keys.has(`${c.musicId}:version:${c.versionId}`)
            ? 'pending'
            : c.existingStatus,
        })),
      insertPending: async (musicId: number, cutKey: string) => {
        const key = `${musicId}:${cutKey}`
        if (keys.has(key)) return false
        keys.add(key)
        writes.push(cutKey)
        return true
      },
    },
  }
}

describe('enqueuePopular', () => {
  const rows = [song(1, 3), song(2, 1), song(3, 2)]

  test('queues the top N as version cuts and reports counts', async () => {
    const { db, writes } = fakeDb(rows)
    const report = await enqueuePopular(db, { limit: 2, dryRun: false })
    expect(writes).toEqual(['version:20', 'version:30'])
    expect(report).toEqual({
      eligible: 3,
      alreadyQueued: 0,
      inserted: 2,
      limit: 2,
      dryRun: false,
    })
  })

  test('is idempotent: a second run only adds the next songs', async () => {
    const { db, writes } = fakeDb(rows)
    await enqueuePopular(db, { limit: 2, dryRun: false })
    const again = await enqueuePopular(db, { limit: 2, dryRun: false })
    expect(writes).toEqual(['version:20', 'version:30', 'version:10'])
    expect(again.alreadyQueued).toBe(2)
    expect(again.inserted).toBe(1)
    const third = await enqueuePopular(db, { limit: 2, dryRun: false })
    expect(third.inserted).toBe(0)
    expect(writes).toHaveLength(3)
  })

  test('dry run writes nothing but reports what it would add', async () => {
    const { db, writes } = fakeDb(rows)
    const report = await enqueuePopular(db, { limit: 5, dryRun: true })
    expect(writes).toEqual([])
    expect(report.inserted).toBe(3)
    expect(report.dryRun).toBe(true)
  })
})
