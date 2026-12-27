import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAnizipClient } from '../../src/libs/images/anizip/client.js'
import type { MediaWriter } from '../../src/libs/images/anizip/media.js'
import {
  type AnizipPayload,
  parseAnizipImages,
  trimPayload,
} from '../../src/libs/images/anizip/parse.js'
import { runAnizip } from '../../src/libs/images/anizip/run.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../src/libs/images/anizip/state.js'
import { anime, gateOf } from '../artworkGate/fixtures.js'

const payload: AnizipPayload = JSON.parse(
  readFileSync('tests/fixtures/images/anizip/mappings.json', 'utf8')
)
/** The identity gate has its own tests; these runs store every title. */
const acceptAll = {
  prime: async () => {},
  resolve: async () => ({ ok: true }) as never,
  confirm: async () => ({ ok: true }) as never,
  require: async () => 'series' as const,
}
const scratch = () => createJsonStore(mkdtempSync(join(tmpdir(), 'az-')))

describe('ani.zip parsing', () => {
  test('maps cover types, drops blank banner and TVDB icon, dedupes, ignores unknown', () => {
    const { items, skippedPlaceholder, idMismatch } = parseAnizipImages(
      21,
      payload
    )
    expect(idMismatch).toBe(false)
    expect(skippedPlaceholder).toBe(2)
    expect(items.map((i) => i.mediaType).sort()).toEqual([
      'background',
      'clearlogo',
      'poster',
    ])
    expect(items.every((i) => i.source === 'anizip' && i.priority === 45)).toBe(
      true
    )
  })

  test('TheTVDB icons are never mapped as clearlogo; real clearlogos are kept', () => {
    const icon =
      'https://artworks.thetvdb.com/banners/series/293088/icons/62076342.jpg'
    const logo =
      'https://artworks.thetvdb.com/banners/v4/series/293088/clearlogo/6a1b2c3d.png'
    const r = parseAnizipImages(30, {
      mappings: { mal_id: 30 },
      images: [
        { coverType: 'Clearlogo', url: icon },
        { coverType: 'Clearlogo', url: logo },
      ],
    })
    expect(r.skippedPlaceholder).toBe(1)
    expect(r.items.map((i) => i.src)).toEqual([logo])
  })

  test('answer for another MAL id is rejected', () => {
    const r = parseAnizipImages(22, payload)
    expect(r.idMismatch).toBe(true)
    expect(r.items).toEqual([])
  })

  test('cache keeps only mal id + images', () => {
    const t = trimPayload(21, { ...payload, episodes: { 1: {} } } as never)
    expect(Object.keys(t).sort()).toEqual([
      'images',
      'mal_id',
      'mappings',
      'status',
    ])
  })
})

describe('ani.zip client + run', () => {
  const fakePool = (log: string[]) => ({
    request: async (url: string) => {
      log.push(url)
      return url.endsWith('=404')
        ? { status: 404, text: '', headers: { get: () => null } }
        : {
            status: 200,
            text: JSON.stringify(payload),
            headers: { get: () => null },
          }
    },
  })

  test('requests mal_id, caches, 404 is cached as notfound', async () => {
    const log: string[] = []
    const client = createAnizipClient({ pool: fakePool(log), store: scratch() })
    expect((await client.get(21)).status).toBe('ok')
    await client.get(21)
    expect((await client.get(404)).status).toBe('notfound')
    expect(log).toEqual([
      'https://api.ani.zip/mappings?mal_id=21',
      'https://api.ani.zip/mappings?mal_id=404',
    ])
  })

  test('429 after retries stops with a ban error', async () => {
    const client = createAnizipClient({
      pool: {
        request: async () => ({
          status: 429,
          text: '',
          headers: { get: () => null },
        }),
      },
      store: scratch(),
      wait: async () => {},
    })
    await expect(client.get(1)).rejects.toThrow('throttling')
  })

  test('run saves through the writer with source anizip, skipping existing', async () => {
    const saved: { items: { mediaType: string }[]; source: string }[] = []
    const existing = new Set([
      'anime|21|https://artworks.thetvdb.com/banners/v4/series/81797/posters/a.jpg',
    ])
    const writer: MediaWriter = {
      existingKeys: async () => existing,
      save: async (items, source) => {
        saved.push({ items: items as never, source })
        return items.length
      },
    }
    const client = createAnizipClient({ pool: fakePool([]), store: scratch() })
    const processed = await createProcessedSet(scratch())
    const report = await runAnizip([21, 404], {
      client,
      writer,
      processed,
      dry: false,
      gate: acceptAll,
      concurrency: 2,
    })
    expect(report).toMatchObject({
      fetched: 1,
      notFound: 1,
      inserted: 2,
      skippedExisting: 1,
      skippedPlaceholder: 2,
    })
    expect(saved).toHaveLength(1)
    expect(saved[0]?.source).toBe('anizip')
    expect(saved[0]?.items.map((i) => i.mediaType).sort()).toEqual([
      'background',
      'clearlogo',
    ])
    expect(processed.has('21')).toBe(true)
  })

  test('dry run writes nothing and leaves ids unprocessed', async () => {
    let wrote = 0
    const writer: MediaWriter = {
      existingKeys: async () => new Set(),
      save: async () => ++wrote,
    }
    const processed = await createProcessedSet(scratch())
    const report = await runAnizip([21], {
      client: createAnizipClient({ pool: fakePool([]), store: scratch() }),
      writer,
      processed,
      dry: true,
      gate: acceptAll,
    })
    expect(wrote).toBe(0)
    expect(report.inserted).toBe(3 - 0)
    expect(processed.has('21')).toBe(false)
  })
})

describe('ani.zip transient failures', () => {
  test('one target that keeps answering 408 fails alone; the run goes on', async () => {
    const pool = {
      request: async (url: string) =>
        url.endsWith('mal_id=7')
          ? { status: 408, text: '', headers: { get: () => null } }
          : {
              status: 200,
              text: JSON.stringify(payload),
              headers: { get: () => null },
            },
    }
    const report = await runAnizip([7, 21], {
      client: createAnizipClient({
        pool,
        store: scratch(),
        maxAttempts: 2,
        wait: async () => {},
      }),
      writer: {
        existingKeys: async () => new Set<string>(),
        save: async () => 0,
      } as never,
      processed: await createProcessedSet(scratch()),
      dry: true,
      gate: acceptAll,
      concurrency: 1,
    })
    expect(report.failed).toBe(1)
    expect(report.fetched).toBe(1)
  })
})

describe('runAnizip identity gate', () => {
  test('stores nothing from an unconfirmed title and counts it', async () => {
    const saved: unknown[] = []
    const processed = new Set<string>()
    const report = await runAnizip([21], {
      client: {
        get: async () => ({
          status: 'ok' as const,
          mal_id: 21,
          mappings: { mal_id: 21, thetvdb_id: 5 },
          images: [
            {
              coverType: 'Poster',
              url: 'https://artworks.thetvdb.com/banners/v4/series/5/p.jpg',
            },
          ],
        }),
      },
      writer: {
        existingKeys: async () => new Set<string>(),
        save: async (items) => {
          saved.push(...items)
          return items.length
        },
      },
      processed: {
        has: (id) => processed.has(id),
        add: (id) => void processed.add(id),
        save: async () => {},
        size: () => processed.size,
      },
      dry: false,
      gate: gateOf([{ anime: anime(21, 'One Piece'), related: [] }], []),
    })
    expect(report.rejected).toBe(1)
    expect(saved).toEqual([])
    expect(processed.size).toBe(0)
  })
})
