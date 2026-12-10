import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  type ResolveDeps,
  resolveAnimeMapping,
} from '../src/libs/mappingReference/resolve.js'
import { tvdbSeedUpsertQuery } from '../src/repositories/animeMapping.js'
import { mapWithRetry } from '../src/utils/mapWithRetry.js'

const mappingsFor = (malId: number, tvdb?: number) => ({
  data: [
    {
      attributes: {
        externalSite: 'myanimelist/anime',
        externalId: String(malId),
      },
    },
    ...(tvdb
      ? [
          {
            attributes: {
              externalSite: 'thetvdb/series',
              externalId: String(tvdb),
            },
          },
        ]
      : []),
  ],
})

const payload = { mal_id: 20, title: 'Naruto' }

const makeDeps = (overrides: Partial<ResolveDeps> = {}): ResolveDeps => ({
  lookupReference: async () => undefined,
  kitsuReverse: async () => null,
  kitsuSearch: async () => ({ data: [] }),
  kitsuMappings: async () => ({ data: [] }),
  tvdbSearch: async () => ({ data: [] }),
  ...overrides,
})

describe('mapWithRetry verifica cada candidato', () => {
  test('un primer hit que no verifica se rechaza y gana el siguiente verificado', async () => {
    const id = await mapWithRetry(
      { title: 'Naruto' },
      async () => ({ json: { data: [{ id: '1555' }, { id: '11' }] } }),
      null,
      'direct',
      1,
      async (candidate) => candidate.id === '11'
    )
    expect(id).toBe('11')
  })

  test('sin ningún candidato verificado -> null', async () => {
    const id = await mapWithRetry(
      { title: 'Naruto' },
      async () => ({ json: { data: [{ id: '1555' }] } }),
      null,
      'direct',
      1,
      async () => false
    )
    expect(id).toBeNull()
  })

  test('sin resultados -> null', async () => {
    const id = await mapWithRetry(
      { title: 'Naruto' },
      async () => ({ json: { data: [] } }),
      null,
      'direct',
      1,
      async () => true
    )
    expect(id).toBeNull()
  })
})

describe('resolveAnimeMapping', () => {
  test('la referencia manda (kitsu y tvdb) sin tocar la red', async () => {
    const result = await resolveAnimeMapping(
      payload,
      makeDeps({
        lookupReference: async () => ({ kitsuId: 11, tvdbId: 78857 }),
        kitsuReverse: async () => {
          throw new Error('no debe llamarse')
        },
      })
    )
    expect(result).toEqual({ kitsuId: 11, tvdbId: 78857 })
  })

  test('sin referencia usa el cruce inverso de Kitsu por MAL id', async () => {
    const result = await resolveAnimeMapping(
      payload,
      makeDeps({
        kitsuReverse: async () => 11,
        kitsuMappings: async () => mappingsFor(20, 78857),
      })
    )
    expect(result).toEqual({ kitsuId: 11, tvdbId: 78857 })
  })

  test('hit de filter[text] verificado (mapea al mismo MAL id) se conserva', async () => {
    const result = await resolveAnimeMapping(
      payload,
      makeDeps({
        kitsuSearch: async () => ({ data: [{ id: '11' }] }),
        kitsuMappings: async (id) =>
          id === 11 ? mappingsFor(20, 78857) : mappingsFor(999),
      })
    )
    expect(result).toEqual({ kitsuId: 11, tvdbId: 78857 })
  })

  test('primer hit que mapea a otro MAL id se rechaza; el segundo verificado gana', async () => {
    const result = await resolveAnimeMapping(
      payload,
      makeDeps({
        kitsuSearch: async () => ({ data: [{ id: '1555' }, { id: '11' }] }),
        kitsuMappings: async (id) =>
          id === 1555 ? mappingsFor(1735) : mappingsFor(20),
      })
    )
    expect(result.kitsuId).toBe(11)
  })

  test('hit sin ningún mapping MAL no es verificable -> null', async () => {
    const result = await resolveAnimeMapping(
      payload,
      makeDeps({
        kitsuSearch: async () => ({ data: [{ id: '1555' }] }),
        kitsuMappings: async () => ({ data: [] }),
      })
    )
    expect(result).toEqual({ kitsuId: null, tvdbId: null })
  })

  test('sin resultados en ningún sitio -> null/null', async () => {
    expect(await resolveAnimeMapping(payload, makeDeps())).toEqual({
      kitsuId: null,
      tvdbId: null,
    })
  })

  test('un kitsu_id del payload que mapea a otro MAL id no se acepta', async () => {
    const result = await resolveAnimeMapping(
      { ...payload, kitsu_id: 1555 },
      makeDeps({ kitsuMappings: async () => mappingsFor(1735, 1) })
    )
    expect(result).toEqual({ kitsuId: null, tvdbId: null })
  })

  test('fallback TVDB solo con confirmación MAL en remote_ids', async () => {
    const unconfirmed = await resolveAnimeMapping(
      payload,
      makeDeps({ tvdbSearch: async () => ({ data: [{ tvdb_id: '5' }] }) })
    )
    expect(unconfirmed.tvdbId).toBeNull()

    const confirmed = await resolveAnimeMapping(
      payload,
      makeDeps({
        tvdbSearch: async () => ({
          data: [
            {
              tvdb_id: '5',
              remote_ids: [{ id: '1', sourceName: 'MyAnimeList' }],
            },
            {
              tvdb_id: '78857',
              remote_ids: [{ id: '20', sourceName: 'MyAnimeList' }],
            },
          ],
        }),
      })
    )
    expect(confirmed).toEqual({ kitsuId: null, tvdbId: 78857 })
  })
})

describe('siembra de tvdb por título', () => {
  test('el upsert conserva el tvdb_id existente (COALESCE), nunca lo pisa', () => {
    const { sql: text } = new PgDialect().sqlToQuery(
      tvdbSeedUpsertQuery([{ malId: 20, tvdbId: 5 }])
    )
    expect(text).toContain('COALESCE("anime_external_ids"."tvdb_id"')
    expect(text).not.toMatch(/SET tvdb_id = excluded/)
  })
})
