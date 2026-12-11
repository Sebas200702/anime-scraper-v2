import { describe, expect, test } from 'bun:test'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { mapMiruroEpisodeToSource } from '../src/libs/miruro/miruro-promote.js'
import type { MiruroEpisodeRow } from '../src/libs/miruro/miruro-types.js'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import type { VideoSourceProvider } from '../src/libs/video-providers/types.js'

interface Captured {
  values: Record<string, unknown>[][]
  sets: Record<string, unknown>[]
}

/** Chainable fake: selects resolve to [], inserts record values and conflict sets. */
const fakeDb = (): { db: NodePgDatabase; captured: Captured } => {
  const captured: Captured = { values: [], sets: [] }
  const selectChain: Record<string, unknown> = {}
  for (const name of ['from', 'where', 'limit']) {
    selectChain[name] = () => selectChain
  }
  selectChain.then = (resolve: (rows: unknown[]) => void) => resolve([])
  const db = {
    select: () => selectChain,
    insert: () => ({
      values: (value: Record<string, unknown>[]) => {
        captured.values.push(value)
        return {
          onConflictDoUpdate: (config: { set: Record<string, unknown> }) => {
            captured.sets.push(config.set)
            return Promise.resolve()
          },
          onConflictDoNothing: () => Promise.resolve(),
        }
      },
    }),
  } as unknown as NodePgDatabase
  return { db, captured }
}

const provider = (
  audioLanguage: string | null,
  hardsubLanguage: string | null
): VideoSourceProvider => ({
  id: 'stub',
  resolveEpisode: async () => ({
    sources: [
      {
        provider: 'stub',
        serverName: 'S',
        audio: 'sub',
        format: 'hls',
        quality: null,
        src: 'https://cdn.example.com/a.m3u8',
        headers: null,
        priority: 10,
        audioLanguage,
        hardsubLanguage,
      },
    ],
    subtitles: [],
  }),
})

const request = {
  malId: 1,
  anilistId: 1,
  title: 'T',
  episodeId: 5,
  episodeNumber: 1,
}

describe('episode_source language columns', () => {
  test('resolveAndPromote writes audio_language and hardsub_language on insert and refresh', async () => {
    const { db, captured } = fakeDb()
    await new ProviderRegistry([provider('ja', 'es')], db).resolveAndPromote(
      request
    )
    expect(captured.values[0]?.[0]).toMatchObject({
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(captured.sets[0]).toHaveProperty('audioLanguage')
    expect(captured.sets[0]).toHaveProperty('hardsubLanguage')
  })

  test('refresh overwrites previous values, including with null', async () => {
    const { db, captured } = fakeDb()
    await new ProviderRegistry([provider(null, null)], db).resolveAndPromote(
      request
    )
    expect(captured.values[0]?.[0]).toHaveProperty('audioLanguage', null)
    expect(captured.values[0]?.[0]).toHaveProperty('hardsubLanguage', null)
    // The refresh overwrites via excluded.*, so null replaces the old value.
    expect(captured.sets[0]).toHaveProperty('audioLanguage')
    expect(captured.sets[0]).toHaveProperty('hardsubLanguage')
  })

  test('mapMiruroEpisodeToSource sets ja for sub and en for dub, no hardsub', () => {
    const row = (audio: string): MiruroEpisodeRow =>
      ({
        id: 1,
        token: 't',
        episodeNumber: 1,
        audio,
        provider: 'sun',
        serverName: 's',
        format: 'hls',
        quality: null,
        headers: null,
        sealedSrc: 'sealed',
        priority: 100,
        fetchedAt: new Date(),
      }) as MiruroEpisodeRow
    expect(mapMiruroEpisodeToSource(row('sub'), 7)).toMatchObject({
      audioLanguage: 'ja',
      hardsubLanguage: null,
    })
    expect(mapMiruroEpisodeToSource(row('dub'), 7)).toMatchObject({
      audioLanguage: 'en',
      hardsubLanguage: null,
    })
  })
})
