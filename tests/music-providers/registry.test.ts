import { describe, expect, test } from 'bun:test'
import {
  type MusicStore,
  MusicProviderRegistry,
} from '../../src/libs/music-providers/registry.js'
import type {
  MusicSourceProvider,
  NormalizedMusicSource,
} from '../../src/libs/music-providers/types.js'
import { lookup } from './fixtures.js'

const source = (
  overrides: Partial<NormalizedMusicSource> = {}
): NormalizedMusicSource => ({
  provider: 'a',
  kind: 'full',
  audioUrl: 'https://a.example/1.ogg',
  resolution: '1080',
  songId: 100,
  versionId: 10,
  version: 1,
  ...overrides,
})

const fakeStore = (found: boolean = true) => {
  const persisted: Array<{
    musicId: number
    sources: readonly NormalizedMusicSource[]
  }> = []
  const store: MusicStore = {
    loadLookup: async (musicId) =>
      found
        ? { status: 'found', lookup: lookup({ musicId }) }
        : { status: 'missing' },
    persist: async (musicId, sources) => {
      persisted.push({ musicId, sources })
    },
  }
  return { store, persisted }
}

const provider = (
  id: string,
  resolve: MusicSourceProvider['resolveMusic']
): MusicSourceProvider => ({ id, resolveMusic: resolve })

describe('MusicProviderRegistry', () => {
  test('returns null and calls no provider when the music id is unknown', async () => {
    const { store, persisted } = fakeStore(false)
    let called = false
    const registry = new MusicProviderRegistry(
      [provider('a', async () => ((called = true), []))],
      store
    )
    expect(await registry.resolve(7)).toBeNull()
    expect(called).toBe(false)
    expect(persisted).toEqual([])
  })

  test('returns no sources and calls no provider when the track is unresolvable', async () => {
    let called = false
    const persisted: unknown[] = []
    const store: MusicStore = {
      loadLookup: async () => ({ status: 'unresolvable' }),
      persist: async (...args) => {
        persisted.push(args)
      },
    }
    const registry = new MusicProviderRegistry(
      [provider('a', async () => ((called = true), []))],
      store
    )
    expect(await registry.resolve(7)).toEqual({ sources: [], providers: [] })
    expect(called).toBe(false)
    expect(persisted).toEqual([])
  })

  test('returns the first hit, in provider order, and persists it', async () => {
    const { store, persisted } = fakeStore()
    const hit = source()
    const registry = new MusicProviderRegistry(
      [provider('a', async () => [hit]), provider('b', async () => [])],
      store
    )
    const result = await registry.resolve(7)
    expect(result).toEqual({ sources: [hit], providers: ['a'] })
    expect(persisted).toEqual([{ musicId: 7, sources: [hit] }])
  })

  test('isolates a provider error and keeps the other provider results', async () => {
    const { store, persisted } = fakeStore()
    const hit = source({ provider: 'b', songId: 200 })
    const registry = new MusicProviderRegistry(
      [
        provider('a', async () => {
          throw new Error('boom')
        }),
        provider('b', async () => [hit]),
      ],
      store
    )
    const result = await registry.resolve(7)
    expect(result).toEqual({ sources: [hit], providers: ['b'] })
    expect(persisted).toEqual([{ musicId: 7, sources: [hit] }])
  })

  test('skips a provider that exceeds its deadline', async () => {
    const { store, persisted } = fakeStore()
    const hit = source({ provider: 'fast' })
    const registry = new MusicProviderRegistry(
      [
        provider('slow', () => new Promise(() => {})),
        provider('fast', async () => [hit]),
      ],
      store,
      { providerDeadlineMs: 20 }
    )
    const result = await registry.resolve(7)
    expect(result).toEqual({ sources: [hit], providers: ['fast'] })
    expect(persisted).toHaveLength(1)
  })

  test('returns no sources and persists nothing when no provider hits', async () => {
    const { store, persisted } = fakeStore()
    const registry = new MusicProviderRegistry(
      [provider('a', async () => [])],
      store
    )
    expect(await registry.resolve(7)).toEqual({ sources: [], providers: [] })
    expect(persisted).toEqual([])
  })

  test('does not drop sources when persistence fails', async () => {
    const hit = source()
    const store: MusicStore = {
      loadLookup: async (musicId) => ({
        status: 'found',
        lookup: lookup({ musicId }),
      }),
      persist: async () => {
        throw new Error('db down')
      },
    }
    const registry = new MusicProviderRegistry(
      [provider('a', async () => [hit])],
      store
    )
    expect(await registry.resolve(7)).toEqual({
      sources: [hit],
      providers: ['a'],
    })
  })

  test('dedupes identical (provider, songId, resolution) sources', async () => {
    const { store } = fakeStore()
    const hit = source()
    const registry = new MusicProviderRegistry(
      [provider('a', async () => [hit, { ...hit }])],
      store
    )
    expect((await registry.resolve(7))?.sources).toEqual([hit])
  })
})
