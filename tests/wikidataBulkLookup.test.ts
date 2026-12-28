import { describe, expect, test } from 'bun:test'
import { knownIds } from '../src/libs/images/wikidata/ids.js'
import { runExtras } from '../src/libs/wikidata-facts/extras/run.js'
import { runFacts } from '../src/libs/wikidata-facts/run.js'
import type { ExtraEntity, ExtrasStore } from '../src/types/wikidataExtras.js'
import type { Entity, FactsStore } from '../src/types/wikidataFacts.js'
import { bindings, q } from './wikidataFactsFixtures.js'

/** Wikidata lists ids 2 (MAL) and 30 (AniList) only. */
const fake = () => {
  const queries: string[] = []
  return {
    queries,
    asked: () =>
      queries.flatMap((query) => {
        const values = /VALUES \?id \{([^}]*)\}/.exec(query)?.[1]
        return values ? [values.trim()] : []
      }),
    client: {
      query: async (query: string) => {
        queries.push(query)
        const listing = !query.includes('VALUES')
        if (!listing) return bindings([])
        if (/P4084 |P4085 |P11490 /.test(query)) return bindings([{ id: '2' }])
        if (/P11227 |P11736 /.test(query)) return bindings([{ id: '30' }])
        return bindings([{ id: '2', item: q('Q1') }])
      },
    },
  }
}

const people = [
  { id: 1, malId: 1, anilistId: 10 },
  { id: 2, malId: 2, anilistId: null },
  { id: 3, malId: 3, anilistId: 30 },
]

const processed = () => {
  const marks = new Set<string>()
  return {
    marks,
    set: {
      has: (key: string) => marks.has(key),
      add: (key: string) => void marks.add(key),
      size: () => marks.size,
      save: async () => {},
    },
  }
}

describe('only the ids Wikidata holds are asked about', () => {
  test('facts: the rest are tried with no request', async () => {
    const wiki = fake()
    const done = processed()
    const store = {
      load: async () =>
        people.map((p) => ({ ...p, current: {} }) as unknown as Entity),
      fill: async () => 0,
    } as FactsStore
    const report = await runFacts(['staff'], {
      client: wiki.client,
      store,
      processed: done.set,
      dry: false,
    })
    expect(wiki.asked()).toEqual(['"2"', '"30"'])
    expect(done.marks.size).toBe(3)
    expect(report.staff!.targets).toBe(3)
  })

  test('extras: the same', async () => {
    const wiki = fake()
    const done = processed()
    const store = {
      load: async () => people as unknown as ExtraEntity[],
      fill: async () => 0,
      addLinks: async () => 0,
    } as ExtrasStore
    await runExtras(['staff'], {
      client: wiki.client,
      store,
      processed: done.set,
      dry: false,
      fresh: true,
      blocked: new Set(),
    })
    expect(wiki.asked()).toEqual(['"2"', '"30"'])
    expect(done.marks.size).toBe(3)
  })

  test('no VALUES query when nobody is listed', async () => {
    const wiki = fake()
    await runFacts(['staff'], {
      client: wiki.client,
      store: {
        load: async () => [
          {
            id: 1,
            malId: 1,
            anilistId: null,
            current: {},
          } as unknown as Entity,
        ],
        fill: async () => 0,
      } as FactsStore,
      processed: processed().set,
      dry: true,
    })
    expect(wiki.asked()).toEqual([])
  })

  test('a list that times out is read in slices of the ids', async () => {
    const queries: string[] = []
    const client = {
      query: async (query: string) => {
        queries.push(query)
        const slice = /STRSTARTS\(\?id, "(\d)"\)/.exec(query)?.[1]
        if (!slice) {
          const error = new Error('query timed out')
          throw error
        }
        return bindings([{ id: `${slice}0` }])
      },
    }
    const ids = await knownIds(client, 'P4085')
    expect([...ids].sort((a, b) => a - b)).toEqual([
      10, 20, 30, 40, 50, 60, 70, 80, 90,
    ])
    expect(queries).toHaveLength(10)
  })
})
