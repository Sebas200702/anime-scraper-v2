import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createAnidbCache } from '../src/libs/anidb/cache.js'
import { buildMalToAnidbMap } from '../src/libs/anidb/dump.js'
import { parseAnidbEpisodes } from '../src/libs/anidb/parse.js'
import {
  type AnidbResponse,
  buildAnidbUrl,
  createAnidbSource,
} from '../src/libs/anidb/source.js'
import { buildFillEpisodeTitlesSql } from '../src/repositories/malEpisodeTitles.js'
import {
  buildAnidbTargetsSql,
  parseAnidbArgs,
  readAnidbEnv,
} from '../src/scripts/fillEpisodeTitlesAnidb.js'

const FIXTURE = readFileSync('tests/fixtures/anidb/anime-sample.xml', 'utf8')
const render = (query: Parameters<PgDialect['sqlToQuery']>[0]) =>
  new PgDialect().sqlToQuery(query)

const harness = (responses: AnidbResponse[]) => {
  const dir = mkdtempSync(join(tmpdir(), 'anidb-test-'))
  const urls: string[] = []
  const sleeps: number[] = []
  let clock = 0
  const source = createAnidbSource({
    client: 'tester',
    clientver: '1',
    cache: createAnidbCache(dir),
    fetchResponse: async (url) => {
      urls.push(url)
      return responses.shift() ?? { status: 200, bytes: new Uint8Array() }
    },
    sleep: async (ms) => {
      sleeps.push(ms)
      clock += ms
    },
    now: () => clock,
  })
  return { source, urls, sleeps, dir }
}

const ok = (xml: string): AnidbResponse => ({
  status: 200,
  bytes: gzipSync(Buffer.from(xml)),
})

describe('parseAnidbEpisodes', () => {
  test('en, x-jat fallback, generic English skipped, specials ignored', () => {
    expect(parseAnidbEpisodes(FIXTURE)).toEqual([
      { number: 1, title: 'Asteroid Blues' },
      { number: 2, title: 'Stray Dog Strut' },
      { number: 3, title: 'Honky Tonk Women' },
      { number: 4, title: 'Tom & Jerry\'s "Gate"' },
    ])
  })
})

describe('anidb source', () => {
  test('gzip response is decoded and cached as gzip', async () => {
    const { source, dir } = harness([ok(FIXTURE)])
    expect(await source.get(23)).toBe(FIXTURE)
    expect(await createAnidbCache(dir).read(23)).toBe(FIXTURE)
    rmSync(dir, { recursive: true })
  })

  test('plain (already decoded) body is cached too', async () => {
    const { source, dir } = harness([
      { status: 200, bytes: Buffer.from(FIXTURE) },
    ])
    expect(await source.get(23)).toBe(FIXTURE)
    expect(await createAnidbCache(dir).read(23)).toBe(FIXTURE)
    rmSync(dir, { recursive: true })
  })

  test('cached aid is never requested again; requests spaced 2.5 s', async () => {
    const { source, urls, sleeps, dir } = harness([ok(FIXTURE), ok(FIXTURE)])
    await source.get(23)
    await source.get(23)
    await source.get(24)
    expect(urls).toHaveLength(2)
    expect(urls[0]).toBe(buildAnidbUrl(23, 'tester', '1'))
    expect(urls[0]).toContain('protover=1&aid=23')
    expect(sleeps).toEqual([2_500])
    expect(source.stats).toEqual({ requested: 2, cached: 1 })
    rmSync(dir, { recursive: true })
  })

  test('banned error stops the loop and is not cached', async () => {
    const { source, urls, dir } = harness([
      ok('<error code="500">banned</error>'),
      ok(FIXTURE),
    ])
    expect(await source.get(1)).toBeUndefined()
    expect(source.stopReason).toContain('banned')
    expect(await source.get(2)).toBeUndefined()
    expect(urls).toHaveLength(1)
    expect(createAnidbCache(dir).has(1)).toBe(false)
    rmSync(dir, { recursive: true })
  })

  test('two consecutive 5xx stop; one 5xx followed by success does not', async () => {
    const a = harness([
      { status: 503, bytes: new Uint8Array() },
      ok(FIXTURE),
      { status: 500, bytes: new Uint8Array() },
    ])
    await a.source.get(1)
    await a.source.get(2)
    await a.source.get(3)
    expect(a.source.stopReason).toBeUndefined()
    const b = harness([
      { status: 502, bytes: new Uint8Array() },
      { status: 502, bytes: new Uint8Array() },
    ])
    await b.source.get(1)
    await b.source.get(2)
    expect(b.source.stopReason).toContain('502')
    rmSync(a.dir, { recursive: true })
    rmSync(b.dir, { recursive: true })
  })

  test('fromCacheOnly never touches the network', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'anidb-test-'))
    const cache = createAnidbCache(dir)
    await cache.write(23, gzipSync(Buffer.from(FIXTURE)))
    let calls = 0
    const source = createAnidbSource({
      client: 'c',
      clientver: '1',
      cache,
      fromCacheOnly: true,
      fetchResponse: async () => {
        calls++
        return { status: 200, bytes: new Uint8Array() }
      },
    })
    expect(await source.get(23)).toBe(FIXTURE)
    expect(await source.get(99)).toBeUndefined()
    expect(calls).toBe(0)
    rmSync(dir, { recursive: true })
  })
})

describe('sql, dump, args, env', () => {
  test('targets SQL: placeholder episodes, members desc, optional mal ids', () => {
    const base = render(buildAnidbTargetsSql())
    expect(base.sql).toContain('btrim(e.title) ~*')
    expect(base.sql).toContain('ORDER BY a.members DESC')
    expect(base.params[0]).toContain('episode \\d+')
    const one = render(buildAnidbTargetsSql([1, 20]))
    expect(one.sql).toContain('a.mal_id IN ($2, $3)')
    expect(one.params.slice(1)).toEqual([1, 20])
  })

  test('fill SQL stays fill-only: UPDATE guarded by placeholder regex, no INSERT', () => {
    const { sql: text } = render(
      buildFillEpisodeTitlesSql([
        { animeId: 1, number: 2, title: 'T', aired: null },
      ])
    )
    expect(text).toContain('UPDATE episode e')
    expect(text).not.toContain('INSERT')
    expect(text).toContain('btrim(e.title) ~*')
  })

  test('dump: MAL id → AniDB id from sources', () => {
    const map = buildMalToAnidbMap({
      data: [
        {
          sources: [
            'https://anidb.net/anime/23',
            'https://myanimelist.net/anime/1',
          ],
        },
        { sources: ['https://myanimelist.net/anime/2'] },
      ],
    })
    expect([...map]).toEqual([[1, 23]])
  })

  test('args and env', () => {
    expect(
      parseAnidbArgs([
        '--mal-id',
        '1,2',
        '--limit=5',
        '--dry',
        '--from-cache-only',
      ])
    ).toEqual({ malIds: [1, 2], limit: 5, dry: true, fromCacheOnly: true })
    expect(() => parseAnidbArgs(['--limit', 'x'])).toThrow('--limit')
    expect(() => readAnidbEnv({})).toThrow('ANIDB_CLIENT')
    expect(readAnidbEnv({ ANIDB_CLIENT: 'c', ANIDB_CLIENTVER: '2' })).toEqual({
      client: 'c',
      clientver: '2',
    })
  })
})

describe('applyEpisodeFills', () => {
  test('reports the UPDATE rowCount, not the number of candidate fills', async () => {
    const { applyEpisodeFills } = await import('../src/libs/anidb/apply.js')
    const fills = [1, 2, 3].map((number) => ({
      animeId: 7,
      number,
      title: `T${number}`,
      aired: null,
    }))
    let calls = 0
    const written = await applyEpisodeFills(async () => {
      calls++
      return { rowCount: 1 }
    }, fills)
    expect(written).toBe(1)
    expect(calls).toBe(1)
    expect(await applyEpisodeFills(async () => ({}), fills)).toBe(0)
    expect(await applyEpisodeFills(async () => ({ rowCount: 9 }), [])).toBe(0)
  })
})
