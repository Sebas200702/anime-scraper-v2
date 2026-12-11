import { describe, expect, test } from 'bun:test'
import { parseDumpReference } from '../src/libs/mappingReference/dump.js'
import {
  parseKitsuReverse,
  parseKitsuTvdbSweep,
} from '../src/libs/mappingReference/kitsu.js'
import { type LoadDeps, runLoad } from '../src/libs/mappingReference/load.js'
import type { ReferenceRow } from '../src/libs/mappingReference/types.js'
import dump from './fixtures/mapping-reference/dump-small.json' with {
  type: 'json',
}
import reverse from './fixtures/mapping-reference/kitsu-reverse.json' with {
  type: 'json',
}
import sweep from './fixtures/mapping-reference/kitsu-tvdb-sweep.json' with {
  type: 'json',
}

describe('parseDumpReference', () => {
  const { rows, duplicates, skipped } = parseDumpReference(dump)

  test('extrae mal/kitsu/anilist del dump y descarta entries sin MAL anime', () => {
    expect(rows).toEqual([
      {
        malId: 1,
        kitsuId: 1,
        anilistId: 1,
        tvdbId: null,
        source: 'offline-db',
      },
      {
        malId: 20,
        kitsuId: 11,
        anilistId: 20,
        tvdbId: null,
        source: 'offline-db',
      },
      {
        malId: 30,
        kitsuId: null,
        anilistId: null,
        tvdbId: null,
        source: 'offline-db',
      },
    ])
    expect(skipped).toBe(2)
  })

  test('un MAL id repetido conserva la primera entry', () => {
    expect(duplicates).toBe(1)
  })
})

describe('parseKitsuReverse', () => {
  test('mapea MAL id -> kitsu id solo para items anime y únicos', () => {
    const result = parseKitsuReverse(reverse)
    expect([...result.entries()].sort((a, b) => a[0] - b[0])).toEqual([
      [20, 11],
      [21, 12],
    ])
  })
})

describe('parseKitsuTvdbSweep', () => {
  test('kitsu id -> tvdb id solo con items anime e ids válidos', () => {
    const { rows, count } = parseKitsuTvdbSweep(sweep)
    expect(rows).toEqual([{ kitsuId: 11, tvdbId: 78857 }])
    expect(count).toBe(3)
  })
})

const makeDeps = (overrides: Partial<LoadDeps> = {}) => {
  const calls = { ensure: 0, upserts: [] as ReferenceRow[][] }
  const deps: LoadDeps = {
    ensureTable: async () => {
      calls.ensure++
    },
    upsert: async (rows) => {
      calls.upserts.push(rows)
      return rows.length
    },
    listAnimeMalIds: async () => [1, 20, 30, 21, 77],
    reverseBatch: async (ids) =>
      new Map(ids.filter((id) => id === 21).map((id) => [id, 12])),
    tvdbSweep: async () =>
      new Map([
        [11, 78857],
        [12, 4242],
      ]),
    ...overrides,
  }
  return { deps, calls }
}

describe('runLoad', () => {
  const dumpRows = parseDumpReference(dump).rows

  test('upsert del dump + reverse de Kitsu para los MAL ids sin kitsu + tvdb por kitsu id', async () => {
    const { deps, calls } = makeDeps()
    const counts = await runLoad(deps, { dry: false, dumpRows })
    expect(calls.ensure).toBe(1)
    const written = calls.upserts.flat()
    const byMal = new Map(written.map((r) => [r.malId, r]))
    expect(byMal.get(20)).toMatchObject({
      kitsuId: 11,
      tvdbId: 78857,
      source: 'offline-db',
    })
    expect(byMal.get(21)).toMatchObject({
      kitsuId: 12,
      tvdbId: 4242,
      source: 'kitsu-api',
    })
    expect(byMal.get(30)?.kitsuId).toBeNull()
    expect(byMal.has(77)).toBe(false)
    expect(counts).toMatchObject({
      fromDump: 3,
      fromKitsuApi: 1,
      withKitsu: 3,
      withTvdb: 2,
      withAnilist: 2,
    })
  })

  test('--limit acota los MAL ids consultados a la API', async () => {
    let asked: number[] = []
    const { deps } = makeDeps({
      listAnimeMalIds: async () => [30, 21, 77],
      reverseBatch: async (ids) => {
        asked = ids
        return new Map()
      },
    })
    await runLoad(deps, { dry: false, dumpRows, limit: 1 })
    expect(asked).toEqual([30])
  })

  test('--dry no crea la tabla ni escribe, pero cuenta', async () => {
    const { deps, calls } = makeDeps()
    const counts = await runLoad(deps, { dry: true, dumpRows })
    expect(calls.ensure).toBe(0)
    expect(calls.upserts).toHaveLength(0)
    expect(counts.fromDump).toBe(3)
    expect(counts.fromKitsuApi).toBe(1)
  })
})
