import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSparqlClient } from '../../src/libs/images/wikidata/client.js'
import type { HttpGet } from '../../src/libs/images/wikidata/http.js'
import type { MediaWriter } from '../../src/libs/images/wikidata/media.js'
import {
  type IdsReport,
  runWikidata,
} from '../../src/libs/images/wikidata/run.js'
import {
  KIND_SPECS,
  MAX_VALUES_PER_QUERY,
  buildQuery,
  chunk,
  parseBindings,
  toCommonsUrl,
  toMediaItems,
} from '../../src/libs/images/wikidata/sparql.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../../src/libs/images/wikidata/state.js'

const fixture = (name: string) =>
  JSON.parse(readFileSync(`tests/fixtures/images/wikidata/${name}`, 'utf8'))

describe('wikidata sparql', () => {
  test('verified properties per kind', () => {
    expect(KIND_SPECS.staff.idProperty).toBe('P4084')
    expect(KIND_SPECS.anime.idProperty).toBe('P4086')
    expect(KIND_SPECS.producer.idProperty).toBe('P11490')
  })

  test('query uses VALUES and rejects chunks over 500', () => {
    expect(buildQuery('staff', [1, 2])).toContain('VALUES ?id { "1" "2" }')
    expect(buildQuery('staff', [1])).toContain('wdt:P11227')
    expect(buildQuery('anime', [1])).toContain('wdt:P154')
    expect(() =>
      buildQuery(
        'anime',
        Array.from({ length: 501 }, (_, i) => i + 1)
      )
    ).toThrow(RangeError)
    expect(chunk([1, 2, 3], 2)).toEqual([[1, 2], [3]])
    expect(MAX_VALUES_PER_QUERY).toBe(500)
  })

  test('commons url: https, width 600, host and extension checked', () => {
    expect(
      toCommonsUrl(
        'http://commons.wikimedia.org/wiki/Special:FilePath/A%20b.jpg'
      )
    ).toBe(
      'https://commons.wikimedia.org/wiki/Special:FilePath/A%20b.jpg?width=600'
    )
    expect(
      toCommonsUrl('http://evil.example.com/wiki/Special:FilePath/x.jpg')
    ).toBeUndefined()
    expect(
      toCommonsUrl('http://commons.wikimedia.org/wiki/Special:FilePath/c.ogv')
    ).toBeUndefined()
  })

  test('parseBindings collapses rows, ignores unrequested ids, keeps ids', () => {
    const map = parseBindings(fixture('staff.json'), new Set([40, 41, 42, 43]))
    expect([...map.keys()].sort()).toEqual([40, 41, 42, 43])
    const noto = map.get(40)
    expect(noto?.images).toHaveLength(2)
    expect(noto?.anilistIds).toEqual([95048])
    expect(noto?.tmdbIds).toEqual([1234])
    expect(map.get(41)?.images).toEqual([])
    expect(map.get(42)?.images).toEqual([]) // wrong host
    expect(map.get(43)?.images).toEqual([]) // not an image
    expect(map.has(999999)).toBe(false)
  })

  test('items: one image per entity with source and priority', () => {
    const map = parseBindings(fixture('staff.json'), new Set([40, 41]))
    const items = toMediaItems('staff', map.values())
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      entityType: 'staff',
      entityId: 40,
      mediaType: 'poster',
      source: 'wikidata',
      priority: 50,
    })
    const logos = toMediaItems(
      'anime',
      parseBindings(fixture('anime-logo.json'), new Set([416])).values()
    )
    expect(logos[0]).toMatchObject({
      entityType: 'anime',
      mediaType: 'clearlogo',
    })
  })
})

describe('wikidata client + run', () => {
  const scratch = () => createJsonStore(mkdtempSync(join(tmpdir(), 'wd-')))
  const response = (status: number, text = '{}', retryAfter?: string) => ({
    status,
    text,
    headers: {
      get: (n: string) => (n === 'retry-after' ? (retryAfter ?? null) : null),
    },
  })

  test('backs off on 429 honouring Retry-After, then caches', async () => {
    const waits: number[] = []
    let calls = 0
    const http: HttpGet = async () =>
      ++calls === 1
        ? response(429, '', '7')
        : response(200, JSON.stringify(fixture('anime-logo.json')))
    const client = createSparqlClient({
      http,
      store: scratch(),
      gapMs: 0,
      wait: async (ms) => void waits.push(ms),
    })
    await client.query('SELECT 1')
    expect(waits).toContain(7000)
    expect(calls).toBe(2)
    await client.query('SELECT 1')
    expect(calls).toBe(2)
    expect(client.stats.cached).toBe(1)
  })

  test('403 stops the run', async () => {
    const client = createSparqlClient({
      http: async () => response(403),
      store: scratch(),
      gapMs: 0,
      wait: async () => {},
    })
    await expect(client.query('x')).rejects.toThrow('stopping')
  })

  test('inserts through saveMedia, skips existing, collects ids, dry writes nothing', async () => {
    const saved: { items: unknown[]; source: string }[] = []
    const existing = new Set<string>()
    const writer: MediaWriter = {
      existingKeys: async () => existing,
      save: async (items, source) => {
        saved.push({ items, source })
        return items.length
      },
    }
    const client = { query: async () => fixture('staff.json') }
    const run = async (dry: boolean) => {
      const ids: IdsReport = { generatedAt: '', staff: {} }
      const processed = await createProcessedSet(scratch())
      const report = await runWikidata(
        { staff: [40, 41] },
        { client, writer, processed, dry, ids }
      )
      return { report, ids, processed }
    }

    const dry = await run(true)
    expect(saved).toHaveLength(0)
    expect(dry.report.kinds.staff?.inserted).toBe(1)
    expect(dry.processed.size()).toBe(0)

    const real = await run(false)
    expect(saved).toHaveLength(1)
    expect(saved[0]?.source).toBe('wikidata')
    expect(real.ids.staff['40']).toEqual({
      qid: 'Q49569',
      anilistIds: [95048],
      tmdbIds: [1234],
    })
    expect(real.ids.staff['41']?.anilistIds).toEqual([777])
    expect(real.processed.has('staff:40')).toBe(true)

    existing.add(
      'staff|40|https://commons.wikimedia.org/wiki/Special:FilePath/Mamiko%20Noto%202.png'
    )
    existing.add(
      'staff|40|https://commons.wikimedia.org/wiki/Special:FilePath/Mamiko%20Noto.jpg'
    )
    const again = await run(false)
    expect(again.report.kinds.staff?.skippedExisting).toBe(1)
    expect(saved).toHaveLength(1)
  })
})

describe('already-stored images are never re-sent to saveMedia', () => {
  test('query string and media type are ignored when comparing', async () => {
    const { insertFresh, mediaKey } = await import(
      '../../src/libs/images/wikidata/media.js'
    )
    const sent: unknown[] = []
    const stored = {
      entityType: 'anime' as const,
      entityId: 7,
      mediaType: 'background', // stored under another type
      src: 'https://artworks.thetvdb.com/banners/x.jpg?v=1',
      size: null,
    }
    const report = await insertFresh(
      [
        {
          ...stored,
          mediaType: 'clearlogo',
          src: 'https://artworks.thetvdb.com/banners/x.jpg',
        },
      ],
      'wikidata',
      {
        existingKeys: async () => new Set([mediaKey(stored)]),
        save: async (items) => (sent.push(...items), items.length),
      },
      false
    )
    expect(sent).toHaveLength(0)
    expect(report).toMatchObject({ skippedExisting: 1, inserted: 0 })
  })
})
