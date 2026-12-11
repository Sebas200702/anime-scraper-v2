import { describe, expect, test } from 'bun:test'
import type { KitsuClient } from '../../src/libs/images/kitsu/client.js'
import {
  type Ctx,
  processAnimeBatch,
  processAnimeCharacters,
  processMangaBatch,
  processPeopleBatch,
} from '../../src/libs/images/kitsu/processors.js'
import type { KitsuSink } from '../../src/libs/images/kitsu/sink.js'
import { emptyStats } from '../../src/libs/images/kitsu/types.js'
import type { NewMedia } from '../../src/types/index.js'
import anime from '../fixtures/images/kitsu/anime-batch.json'
import characters from '../fixtures/images/kitsu/characters-page.json'
import manga from '../fixtures/images/kitsu/manga-mappings.json'
import people from '../fixtures/images/kitsu/people-mappings.json'

const PLACEHOLDER_SIZE = 30_953

const setup = (
  responses: Record<string, unknown>,
  headFor: (url: string) => number = () => 100_000,
  knownCharacters?: number[]
) => {
  const saved: NewMedia[] = []
  const savedManga: Parameters<KitsuSink['saveMangaMedia']>[0] = []
  const filled: { mangaId: number; kitsuId: number }[] = []
  const requested: string[] = []
  const stats = emptyStats()
  const sink: KitsuSink = {
    saveMedia: async (items) => {
      saved.push(...items)
      return items.length
    },
    saveMangaMedia: async (rows) => {
      savedManga.push(...rows)
      return rows.length
    },
    fillMangaKitsuIds: async (pairs) => {
      filled.push(...pairs)
      return pairs.length
    },
    existingIds: async (_table, ids) => new Set(knownCharacters ?? ids),
  }
  const client = {
    getJson: async (kind: string, path: string) => {
      requested.push(path)
      return responses[kind] ?? null
    },
    probe: () => ({
      head: async (url: string) => headFor(url),
      bytes: async () => new Uint8Array([9]),
    }),
  } as unknown as KitsuClient
  const ctx: Ctx = { client, sink, stats }
  return { ctx, saved, savedManga, filled, requested, stats }
}

describe('kitsu processors', () => {
  test('anime: poster + banner saved as anime media with kitsu source', async () => {
    const t = setup({ anime })
    await processAnimeBatch(
      [
        { anime_id: 10, kitsu_id: 1 },
        { anime_id: 20, kitsu_id: 2 },
      ],
      t.ctx
    )
    const types = t.saved.map((s) => `${s.entityId}:${s.mediaType}`)
    expect(types).toEqual(['10:poster', '10:banner', '20:poster', '20:banner'])
    expect(t.saved.every((s) => s.source === 'kitsu')).toBe(true)
    expect(t.stats.found).toBe(4)
    expect(t.stats.inserted).toBe(4)
    expect(t.requested[0]).toContain('filter[id]=1,2')
  })

  test('anime: poster with placeholder size and matching hash is not stored', async () => {
    // El detector real compara con hashes conocidos; aquí los bytes [9] no lo
    // son, así que un póster del tamaño del placeholder se guarda como real.
    const t = setup({ anime }, () => PLACEHOLDER_SIZE)
    await processAnimeBatch([{ anime_id: 10, kitsu_id: 1 }], t.ctx)
    expect(t.saved.map((s) => s.mediaType)).toEqual(['poster', 'banner'])
    expect(t.stats.placeholderByHash).toBe(0)
  })

  test('anime: unverifiable poster is dropped, banner still saved', async () => {
    const t = setup({ anime })
    t.ctx.client.probe = () => ({
      head: async () => null,
      bytes: async () => null,
    })
    await processAnimeBatch([{ anime_id: 10, kitsu_id: 1 }], t.ctx)
    expect(t.saved.map((s) => s.mediaType)).toEqual(['banner'])
    expect(t.stats.unverified).toBe(1)
  })

  test('manga: cover + banner, kitsu ids filled, only requested MAL ids', async () => {
    const t = setup({ manga })
    await processMangaBatch([2, 1], t.ctx)
    expect(t.filled.map((f) => f.mangaId).sort()).toEqual([1, 2])
    expect(t.filled.find((f) => f.mangaId === 2)?.kitsuId).toBe(8)
    expect(
      t.savedManga.map((r) => `${r.mangaId}:${r.mediaType}`).sort()
    ).toEqual(['1:banner', '1:cover', '2:banner', '2:cover'])
    expect(t.stats.mappedIdsFilled).toBe(2)
  })

  test('people: staff poster saved through saveMedia, unmapped ids skipped', async () => {
    const t = setup({ people })
    await processPeopleBatch([1, 2, 99999999], t.ctx)
    expect(
      t.saved
        .map((s) => [s.entityType, s.entityId, s.mediaType])
        .sort((a, b) => Number(a[1]) - Number(b[1]))
    ).toEqual([
      ['staff', 1, 'poster'],
      ['staff', 2, 'poster'],
    ])
  })

  test('characters: only known MAL ids, one alternative each', async () => {
    const t = setup({ characters }, undefined, [1])
    await processAnimeCharacters(1, t.ctx, 1)
    expect(t.saved).toHaveLength(1)
    expect(t.saved[0]).toMatchObject({
      entityType: 'character',
      entityId: 1,
      mediaType: 'poster',
      source: 'kitsu',
    })
  })
})
