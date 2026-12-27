import { describe, expect, test } from 'bun:test'
import { createMappingCheck } from '../../src/libs/artworkGate/mappingCheck.js'
import type { ArtworkGate } from '../../src/libs/artworkGate/types.js'
import { enrichAnimeEpisodesFromAniZip } from '../../src/libs/episodes/anizip-enrich.js'
import { anime, gateOf, owner } from './fixtures.js'

const context = { anime: anime(21, 'Monster'), related: [] }

const setup = (
  gate: ArtworkGate,
  { keys = true, mappings = { thetvdb_id: 5 } as object } = {}
) => {
  const writes: unknown[] = []
  const logs: string[] = []
  const rows = [
    [
      {
        id: 1,
        number: 1,
        title: 'Episode 1',
        synopsis: null,
        aired: null,
        duration: null,
      },
    ],
    [],
  ]
  let selects = 0
  const db = {
    select: () => ({
      from: () => ({ where: async () => rows[selects++ % 2] }),
    }),
    update: () => ({
      set: (patch: unknown) => ({
        where: async () => void writes.push(patch),
      }),
    }),
    insert: () => ({
      values: (values: unknown) => ({
        onConflictDoNothing: () => ({
          returning: async () => {
            writes.push(values)
            return [{ id: 1 }]
          },
        }),
      }),
    }),
  }
  const mappingCheck = createMappingCheck({
    gate,
    canCheck: () => keys,
    log: (line) => logs.push(line),
  })
  const run = () =>
    enrichAnimeEpisodesFromAniZip(db as never, 21, {
      mappingCheck,
      fetchImpl: (async () =>
        Response.json({
          mappings,
          episodes: {
            '1': {
              title: { en: 'Herr Dr. Tenma' },
              image: 'https://cdn.example.com/1.jpg',
            },
          },
        })) as unknown as typeof fetch,
    })
  return { run, writes, logs }
}

const stored = { updatedEpisodes: 1, insertedThumbnails: 1 }

describe('ani.zip episodes and the identity gate', () => {
  test('confirmed mapping: stored', async () => {
    const { run } = setup(
      gateOf([context], [owner('tvdb-series-5', 'Monster')])
    )
    expect(await run()).toMatchObject(stored)
  })

  test('mapping of another title: nothing stored, logged', async () => {
    const { run, writes, logs } = setup(
      gateOf([context], [owner('tvdb-series-5', 'Heat')])
    )
    expect(await run()).toMatchObject({
      ok: true,
      foreignMapping: true,
      updatedEpisodes: 0,
      insertedThumbnails: 0,
    })
    expect(writes).toEqual([])
    expect(logs.join()).toContain('21')
  })

  test('same title, no animation genre: stored, logged once', async () => {
    const { run, logs } = setup(
      gateOf(
        [context],
        [owner('tvdb-series-5', 'Monster', { genres: ['Drama'] })]
      )
    )
    expect(await run()).toMatchObject(stored)
    expect(await run()).toMatchObject(stored)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('review')
  })

  test('cannot check: present behaviour, logged once', async () => {
    const down: ArtworkGate = {
      ...gateOf([context], []),
      resolve: async () => {
        throw new Error('TVDB request failed: 503')
      },
    }
    const foreign = gateOf([context], [owner('tvdb-series-5', 'Heat')])
    for (const { run, logs } of [
      setup(down),
      setup(foreign, { keys: false }),
      setup(foreign, { mappings: {} }),
      setup(gateOf([context], [])),
    ]) {
      expect(await run()).toMatchObject(stored)
      expect(await run()).toMatchObject(stored)
      expect(logs).toHaveLength(1)
    }
  })

  test('the verdict is looked up once per anime', async () => {
    const calls = { lookups: [] as string[], loads: [], logs: [] }
    const base = gateOf([context], [owner('tvdb-series-5', 'Monster')], calls)
    let resolved = 0
    const { run } = setup({
      ...base,
      resolve: (...args) => {
        resolved++
        return base.resolve(...args)
      },
    })
    await run()
    await run()
    expect(resolved).toBe(1)
  })
})
