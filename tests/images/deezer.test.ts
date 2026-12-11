import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RateGate } from '../../src/core/rateGate.js'
import { createDeezerClient } from '../../src/libs/images/deezer/client.js'
import {
  deezerSearchUrl,
  isQuotaError,
  parseDeezer,
  parseOembed,
  titleVariants,
} from '../../src/libs/images/deezer/providers.js'
import { runDeezer } from '../../src/libs/images/deezer/run.js'
import type { MediaWriter } from '../../src/libs/images/music/media.js'
import {
  NoProxiesError,
  createProxyPool,
} from '../../src/libs/images/music/pool.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../src/libs/images/music/state.js'

const fx = (n: string) =>
  JSON.parse(readFileSync(`tests/fixtures/images/deezer/${n}`, 'utf8'))

describe('deezer parsing', () => {
  test('keeps real covers, drops empty-cover and missing-cover rows', () => {
    const out = parseDeezer(fx('search.json'))
    expect(out.map((c) => c.artist)).toEqual([
      'TK from 凛として時雨',
      'Someone Else',
      'Someone Else',
    ])
    expect(out[0]?.cover).toContain('1000x1000')
    expect(isQuotaError(fx('quota.json'))).toBe(true)
    expect(isQuotaError(fx('search.json'))).toBe(false)
  })

  test('search url and title variants', () => {
    expect(new URL(deezerSearchUrl('A "b"', 'C')).searchParams.get('q')).toBe(
      'track:"A  b" artist:"C"'
    )
    expect(titleVariants('Lost (TV Size) feat. X')).toEqual([
      'Lost (TV Size) feat. X',
      'Lost',
    ])
    expect(titleVariants('Plain')).toEqual(['Plain'])
  })
})

describe('oembed parsing', () => {
  test('thumbnail upscaled to 640', () => {
    expect(parseOembed(fx('oembed.json'))).toBe(
      'https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273abcdef'
    )
    expect(parseOembed({})).toBeUndefined()
  })
})

const track = {
  musicId: 1,
  title: 'Unravel',
  artists: ['TK from 凛として時雨'],
}

const makeClient = (
  search: (t: string, a?: string) => Promise<unknown[]>,
  oembed: (u: string) => Promise<string | undefined> = async () => undefined
) => ({ search, oembed }) as never

const memWriter = (stored: string[] = []) => {
  const saved: { src: string; priority?: number }[] = []
  const writer: MediaWriter = {
    existingKeys: async (items) =>
      new Set(
        items
          .filter((i) => stored.includes(i.src))
          .map((i) => `${i.entityType}|${i.entityId}|${i.src}`)
      ),
    save: async (items) => {
      saved.push(...items)
      return items.length
    },
  }
  return { writer, saved }
}

const runWith = async (
  targets: Parameters<typeof runDeezer>[0],
  client: ReturnType<typeof makeClient>,
  writer: MediaWriter
) =>
  runDeezer(targets, {
    client,
    writer,
    processed: await createProcessedSet(
      createJsonStore(mkdtempSync(join(tmpdir(), 'dz-')))
    ),
    dry: false,
    concurrency: 2,
  })

describe('runDeezer', () => {
  test('accepts strict match, rejects wrong artist or title', async () => {
    const good = {
      title: 'Unravel',
      artist: 'TK from 凛として時雨',
      cover: 'https://cdn-images.dzcdn.net/g.jpg',
    }
    const wrongArtist = {
      title: 'Unravel',
      artist: 'Someone Else',
      cover: 'https://cdn-images.dzcdn.net/w.jpg',
    }
    const wrongTitle = {
      title: 'Another Song',
      artist: 'TK from 凛として時雨',
      cover: 'https://cdn-images.dzcdn.net/t.jpg',
    }
    const a = memWriter()
    const ra = await runWith(
      [track],
      makeClient(async () => [good]),
      a.writer
    )
    expect(ra.matched).toBe(1)
    expect(a.saved[0]).toMatchObject({
      source: 'deezer',
      priority: 45,
      mediaType: 'cover',
    })
    for (const bad of [wrongArtist, wrongTitle]) {
      const b = memWriter()
      const rb = await runWith(
        [track],
        makeClient(async () => [bad]),
        b.writer
      )
      expect(rb.matched).toBe(0)
      expect(rb.noMatch).toBe(1)
      expect(b.saved).toHaveLength(0)
    }
  })

  test('falls back to title-only query when artist query is empty', async () => {
    const calls: (string | undefined)[] = []
    const cand = {
      title: 'Unravel',
      artist: 'TK from 凛として時雨',
      cover: 'https://cdn-images.dzcdn.net/g.jpg',
    }
    const w = memWriter()
    const r = await runWith(
      [track],
      makeClient(async (_t, artist) => {
        calls.push(artist)
        return artist ? [] : [cand]
      }),
      w.writer
    )
    expect(calls).toEqual([
      'TK from 凛として時雨',
      'TK from 凛として時雨',
      undefined,
    ])
    expect(r.matched).toBe(1)
  })

  test('different artists among passing hits are ambiguous', async () => {
    const mk = (artist: string) => ({
      title: 'Unravel',
      artist,
      cover: `https://cdn-images.dzcdn.net/${artist}.jpg`,
    })
    const w = memWriter()
    const r = await runWith(
      [{ ...track, artists: ['Unravel Artist'] }],
      makeClient(async () => [mk('Unravel Artist'), mk('Unravel Artisr')]),
      w.writer
    )
    expect(r.ambiguous).toBe(1)
    expect(r.matched).toBe(0)
    expect(w.saved).toHaveLength(0)
  })

  test('skips a src the track already has (never overwrites)', async () => {
    const src = 'https://cdn-images.dzcdn.net/g.jpg'
    const cand = {
      title: 'Unravel',
      artist: 'TK from 凛として時雨',
      cover: src,
    }
    const w = memWriter([src])
    const r = await runWith(
      [track],
      makeClient(async () => [cand]),
      w.writer
    )
    expect(r.matched).toBe(1)
    expect(r.deezer.skippedExisting).toBe(1)
    expect(r.deezer.inserted).toBe(0)
    expect(w.saved).toHaveLength(0)
  })

  test('spotify oEmbed fills tracks Deezer cannot match', async () => {
    const w = memWriter()
    const r = await runWith(
      [{ ...track, spotifyUrl: 'https://open.spotify.com/track/abc' }],
      makeClient(
        async () => [],
        async () =>
          'https://image-cdn-ak.spotifycdn.com/image/ab67616d0000b273x'
      ),
      w.writer
    )
    expect(r.spotifyMatched).toBe(1)
    expect(w.saved[0]).toMatchObject({ source: 'spotify', priority: 40 })
  })

  test('a failing track only fails itself; a 200 streak stops the run', async () => {
    const w = memWriter()
    const boom = makeClient(async () => {
      throw new Error('boom')
    })
    const r = await runWith([track, { ...track, musicId: 2 }], boom, w.writer)
    expect(r.failed).toBe(2)
    const many = Array.from({ length: 300 }, (_, i) => ({
      ...track,
      musicId: i + 1,
    }))
    await expect(runWith(many, boom, w.writer)).rejects.toThrow(/in a row/)
  })
})

describe('client + pool', () => {
  test('quota body is retried then reported as transient failure', async () => {
    let calls = 0
    const pool = {
      request: async () => {
        calls++
        return {
          status: 200,
          text: JSON.stringify(fx('quota.json')),
          headers: {} as never,
        }
      },
    }
    const client = createDeezerClient({
      deezer: pool,
      spotify: pool,
      wait: async () => {},
    })
    await expect(client.search('x', 'y')).rejects.toThrow(/quota/i)
    expect(calls).toBe(4)
  })

  test('never goes direct when the pool is empty', async () => {
    let called = false
    const pool = createProxyPool({
      proxies: {
        proxies: [],
        acquire: () => undefined,
        reportFailure() {},
        reportSuccess() {},
      },
      gate: new RateGate(),
      http: async () => {
        called = true
        return { status: 200, text: '{}', headers: {} as never }
      },
      limits: { perMinute: 100 },
    })
    await expect(
      pool.request('https://api.deezer.com/search?q=x')
    ).rejects.toBeInstanceOf(NoProxiesError)
    expect(called).toBe(false)
  })
})

describe('name variants', () => {
  test('original-script bracket text becomes its own variant', () => {
    expect(titleVariants('Uran no Theme (ウランのテーマ)')).toEqual([
      'Uran no Theme (ウランのテーマ)',
      'Uran no Theme',
      'ウランのテーマ',
    ])
  })
})
