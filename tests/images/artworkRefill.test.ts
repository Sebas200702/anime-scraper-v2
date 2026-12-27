import { describe, expect, test } from 'bun:test'
import { parseRefillArgs } from '../../src/libs/images/artworkRefill/args.js'
import { fetchBackoff } from '../../src/libs/images/artworkRefill/backoff.js'
import {
  isBorrowed,
  typesFor,
} from '../../src/libs/images/artworkRefill/borrowed.js'
import {
  tmdbResumeKey,
  tvdbResumeKey,
} from '../../src/libs/images/artworkRefill/resumeKeys.js'
import {
  buildRefillSql,
  buildRefillUndoSql,
} from '../../src/libs/images/artworkRefill/sql.js'
import { pickTmdbId } from '../../src/libs/images/artworkRefill/strictTmdb.js'
import type { SharedSeries } from '../../src/libs/images/tvdb/shared.js'

const movie = {
  animeType: 'Movie',
  kind: 'series',
  verdict: 'franchise',
} as const
const wanted = ['poster', 'background', 'clearlogo']

describe('art a movie borrows from its franchise series', () => {
  test('only a movie confirmed as part of a series borrows', () => {
    expect(isBorrowed(movie)).toBe(true)
    expect(isBorrowed({ ...movie, animeType: 'OVA' })).toBe(false)
    expect(isBorrowed({ ...movie, verdict: 'match' })).toBe(false)
    expect(isBorrowed({ ...movie, kind: 'movie' })).toBe(false)
  })
  test('fills only the types the movie lacks, never posters', () => {
    const lacking = ['poster', 'clearlogo']
    expect(typesFor(movie, wanted, lacking, false)).toEqual(['clearlogo'])
  })
  test('is left out while the own art is being fetched', () => {
    expect(typesFor(movie, wanted, wanted, true)).toEqual([])
  })
  test('leaves other anime alone', () => {
    const own = { ...movie, verdict: 'match' } as const
    expect(typesFor(own, wanted, [], true)).toEqual(wanted)
  })
})

describe('resume keys', () => {
  test('change with the id, the kind and the anime', () => {
    const a = tvdbResumeKey({
      tvdbId: 5,
      type: null,
      missing: { 1: ['banner'] },
    })
    const others: SharedSeries[] = [
      { tvdbId: 6, type: null, missing: { 1: ['banner'] } },
      { tvdbId: 5, type: 'Movie', missing: { 1: ['banner'] } },
      { tvdbId: 5, type: null, missing: { 2: ['banner'] } },
    ]
    for (const other of others) expect(tvdbResumeKey(other)).not.toBe(a)
    const t = tmdbResumeKey({ animeId: 1, tmdbId: 5, type: 'TV' })
    expect(tmdbResumeKey({ animeId: 1, tmdbId: 6, type: 'TV' })).not.toBe(t)
    expect(tmdbResumeKey({ animeId: 1, tmdbId: 5, type: 'Movie' })).not.toBe(t)
  })
})

describe('strict TMDB pick', () => {
  const row = { title: 'Monster', year: 2004, type: 'TV' }
  const hit = (id: number, firstAirDate: string | null = '2004-04-07') => ({
    id,
    name: 'Monster',
    originalName: 'Monster',
    firstAirDate,
    mediaType: 'tv' as const,
    isAnimation: true,
  })
  test('takes the one animated title of the same kind and year', () => {
    expect(pickTmdbId([hit(1)], row)).toEqual({ id: 1, ambiguous: false })
  })
  test('refuses an unknown year on either side', () => {
    expect(pickTmdbId([hit(1, null)], row).id).toBeNull()
    expect(pickTmdbId([hit(1)], { ...row, year: null }).id).toBeNull()
  })
  test('discards several ids unless one has the exact year', () => {
    expect(pickTmdbId([hit(1), hit(2)], row)).toEqual({
      id: null,
      ambiguous: true,
    })
    expect(pickTmdbId([hit(1), hit(2, '2005-01-01')], row).id).toBe(1)
  })
})

describe('429 backoff', () => {
  const answers = (...codes: number[]) => {
    const waits: number[] = []
    const run = fetchBackoff(
      'u',
      {},
      {
        fetch: async () => new Response('', { status: codes.shift() ?? 200 }),
        wait: async (ms) => void waits.push(ms),
      }
    )
    return { run, waits }
  }
  test('waits longer after each 429', async () => {
    const { run, waits } = answers(429, 429, 200)
    expect((await run).status).toBe(200)
    expect(waits).toEqual([2000, 4000])
  })
  test('gives up with an error', async () => {
    const { run } = answers(429, 429, 429, 429, 429, 429)
    await expect(run).rejects.toThrow('429')
  })
})

describe('arguments', () => {
  test('reads ids, phases and limits', () => {
    const args = parseRefillArgs(
      ['--dry', '--gaps', '--own-only', '--mal-id', '1,2', '--out', 'x'],
      () => ''
    )
    expect(args).toMatchObject({
      dry: true,
      gaps: true,
      ownOnly: true,
      malIds: [1, 2],
      out: 'x',
      limit: undefined,
    })
  })
  test('takes a time limit in minutes', () => {
    expect(parseRefillArgs(['--minutes', '90'], () => '').minutes).toBe(90)
  })
  test('reads an ids file in its order', () => {
    const args = parseRefillArgs(['--ids-file', 'f'], () => '9\n3\n')
    expect(args.malIds).toEqual([9, 3])
  })
  test('refuses an empty target list and a write with an overlay', () => {
    expect(() => parseRefillArgs(['--ids-file', 'f'], () => '')).toThrow()
    expect(() => parseRefillArgs(['--overlay', 'f'], () => '[]')).toThrow()
  })
})

describe('refill files', () => {
  const sql = buildRefillSql(
    [
      {
        animeId: 1,
        mediaType: 'poster',
        src: "a'b",
        size: 'default',
        source: 'tvdb',
        priority: 30,
        language: null,
        width: null,
        height: null,
      },
    ],
    [{ animeId: 32281, provider: 'tvdb', newId: 197, wrongId: 341 }]
  )
  test('are one transaction each, without psql commands', () => {
    for (const text of [sql, buildRefillUndoSql()]) {
      expect(text.match(/^BEGIN;$/gm)).toHaveLength(1)
      expect(text.trimEnd().endsWith('COMMIT;')).toBe(true)
      expect(text).not.toMatch(/^\\/m)
    }
  })
  test('inserts by natural key and records what it added', () => {
    expect(sql).toContain("'a''b'")
    expect(sql).toContain('ON CONFLICT (anime_id, media_type, src) DO NOTHING')
    expect(sql).toContain('ingest.anime_media_refill_added_20261226')
  })
  test('writes an id only over NULL or the known wrong value', () => {
    expect(sql).toContain("(32281, 'tvdb', 197, 341)")
    expect(sql).toContain('x.tvdb_id IS NULL OR x.tvdb_id = f.wrong_id')
  })
})
