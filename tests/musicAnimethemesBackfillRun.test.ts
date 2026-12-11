import { describe, expect, test } from 'bun:test'
import { createAnimeThemesClient } from '../src/libs/music/animethemesBackfill/client.js'
import type { BackfillWriter } from '../src/libs/music/animethemesBackfill/db.js'
import { parseAnimeThemesResponse } from '../src/libs/music/animethemesBackfill/parse.js'
import { planInserts } from '../src/libs/music/animethemesBackfill/plan.js'
import { runBackfill } from '../src/libs/music/animethemesBackfill/run.js'
import type {
  StoredState,
  TrackRow,
} from '../src/libs/music/animethemesBackfill/types.js'
import batch from './fixtures/music/animethemes/batch.json' with {
  type: 'json',
}
import gql from './fixtures/music/animethemes/graphql.json' with {
  type: 'json',
}

const memoryStore = () => {
  const data = new Map<string, unknown>()
  return {
    data,
    get: async <T>(key: string) => data.get(key) as T | undefined,
    set: async (key: string, value: unknown) => void data.set(key, value),
  }
}
const okPool = (bodies: unknown[]) => {
  const urls: string[] = []
  return {
    urls,
    request: async (url: string) => {
      urls.push(url)
      return {
        status: 200,
        text: JSON.stringify(bodies.shift() ?? { anime: [] }),
        headers: { get: () => null },
      }
    },
  }
}

describe('client', () => {
  test('batches ids in one request and caches found and not-found ids', async () => {
    const pool = okPool([batch])
    const store = memoryStore()
    const client = createAnimeThemesClient({ pool, store })
    const first = await client.get([40748, 5])
    expect(pool.urls).toHaveLength(1)
    expect(pool.urls[0]).toContain('filter[external_id]=40748,5')
    expect(first.get(40748)?.themes).toHaveLength(2)
    expect(first.get(5)).toBeNull()
    await client.get([40748, 5])
    expect(pool.urls).toHaveLength(1)
  })

  test('a batch that matches nothing falls back to single ids and caches no negative', async () => {
    const pool = okPool([{ anime: [] }, batch, { anime: [] }])
    const client = createAnimeThemesClient({ pool, store: memoryStore() })
    const res = await client.get([40748, 7])
    expect(pool.urls).toHaveLength(3)
    expect(res.get(40748)?.malId).toBe(40748)
  })

  test('a non-200 answer fails the batch', async () => {
    const pool = {
      request: async () => ({
        status: 503,
        text: '<html>',
        headers: { get: () => null },
      }),
    }
    const client = createAnimeThemesClient({ pool, store: memoryStore() })
    await expect(client.get([1])).rejects.toThrow('HTTP 503')
  })
})

describe('graphql fallback', () => {
  const gqlPool = () => {
    const calls: { url: string; body?: string }[] = []
    return {
      calls,
      request: async (url: string, options: { body?: string } = {}) => {
        calls.push({ url, body: options.body })
        if (url.startsWith('https://api.')) {
          return { status: 503, text: '<html>', headers: { get: () => null } }
        }
        return {
          status: 200,
          text: JSON.stringify(gql),
          headers: { get: () => null },
        }
      },
    }
  }

  test('auto switches to GraphQL after a REST 5xx and parses the same shape', async () => {
    const pool = gqlPool()
    const client = createAnimeThemesClient({ pool, store: memoryStore() })
    const res = await client.get([1, 40748])
    const bebop = res.get(1)
    expect(bebop?.themes.map((t) => [t.type, t.sequence, t.title])).toEqual([
      ['OP', 1, 'Tank!'],
      ['ED', 1, 'The Real Folk Blues'],
      ['ED', 2, 'Space Lion'],
      ['ED', 3, 'Blue'],
    ])
    expect(bebop?.themes[0]?.entries[0]?.videos[0]).toEqual({
      id: 12907,
      resolution: '720',
      audioUrl: 'https://a.animethemes.moe/CowboyBebop-OP1.ogg',
      videoUrl: 'https://v.animethemes.moe/CowboyBebop-OP1.webm',
    })
    expect(res.get(40748)?.themes).toHaveLength(4)
    expect(pool.calls.map((c) => c.url.slice(0, 20))).toEqual([
      'https://api.animethe',
      'https://graphql.anim',
    ])
    expect(pool.calls[1]?.body).toContain('id: [1, 40748]')
    await client.get([123])
    expect(pool.calls.at(-1)?.url).toContain('graphql')
  })

  test('--source rest never uses GraphQL', async () => {
    const pool = gqlPool()
    const client = createAnimeThemesClient({
      pool,
      store: memoryStore(),
      source: 'rest',
    })
    await expect(client.get([1])).rejects.toThrow('HTTP 503')
    expect(pool.calls).toHaveLength(1)
  })
})

describe('runBackfill', () => {
  const tracks: TrackRow[] = [
    {
      id: 1000000001,
      animeId: 40748,
      type: 'OP',
      title: 'Kaikai Kitan',
      sequence: null,
      playable: false,
    },
    {
      id: 9466,
      animeId: 40748,
      type: 'ED',
      title: 'LOST IN PARADISE',
      sequence: null,
      playable: false,
    },
  ]
  const stored: StoredState = {
    versionOwner: new Map(),
    resolutionKeys: new Set(),
  }
  const writer: BackfillWriter = {
    plan: async (matches) => planInserts(matches, stored),
    write: async (plan) => {
      for (const v of plan.versions)
        stored.versionOwner.set(v.versionId, v.musicId)
      for (const r of plan.resolutions)
        stored.resolutionKeys.add(`${r.songId}:${r.resolution}`)
      return {
        versions: plan.versions.length,
        resolutions: plan.resolutions.length,
      }
    },
  }
  const processed = {
    has: () => false,
    add: () => undefined,
    size: () => 0,
    save: async () => {},
  }
  const run = () =>
    runBackfill([40748], {
      client: {
        get: async () =>
          new Map([[40748, parseAnimeThemesResponse(batch)[0] ?? null]]),
      },
      writer,
      tracksByAnime: new Map([[40748, tracks]]),
      processed,
      dry: false,
      concurrency: 1,
      batchSize: 25,
      reportFile: null,
    })

  test('writes matches once and a second run inserts 0', async () => {
    const first = await run()
    expect(first.tracksMatched).toBe(2)
    expect(first.tracksNewlyPlayable).toBe(2)
    expect(first.versionsInserted).toBe(2)
    expect(first.resolutionsInserted).toBe(3)
    const second = await run()
    expect(second.tracksNewlyPlayable).toBe(0)
    expect(second.versionsInserted).toBe(0)
    expect(second.resolutionsInserted).toBe(0)
  })

  test('stops after a streak of failed batches', async () => {
    await expect(
      runBackfill([1, 2, 3, 4], {
        client: {
          get: async () => {
            throw new Error('down')
          },
        },
        writer,
        tracksByAnime: new Map(),
        processed,
        dry: true,
        concurrency: 1,
        batchSize: 1,
        maxFailureStreak: 2,
        reportFile: null,
      })
    ).rejects.toThrow('2 batches failed in a row')
  })
})
