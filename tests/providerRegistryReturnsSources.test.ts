import { describe, expect, test } from 'bun:test'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  VideoSourceProvider,
} from '../src/libs/video-providers/types.js'

const source = (provider: string, priority = 10): NormalizedVideoSource => ({
  provider,
  serverName: 'S',
  audio: 'sub',
  format: 'hls',
  quality: null,
  src: `https://cdn.example.com/${provider}.m3u8`,
  headers: null,
  priority,
  audioLanguage: 'ja',
  hardsubLanguage: null,
})

const track: NormalizedSubtitleTrack = {
  provider: 'stub',
  language: 'es',
  src: 'https://cdn.example.com/es.vtt',
}

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const request = { malId: 1, episodeNumber: 1 }

/** A db that records any write; the resolve path must never insert. */
const writeSpyDb = () => {
  const writes: unknown[] = []
  const chain: Record<string, unknown> = {}
  for (const name of ['from', 'where', 'limit']) chain[name] = () => chain
  chain.then = (resolve: (rows: unknown[]) => void) => resolve([])
  const db = {
    select: () => chain,
    insert: (table: unknown) => {
      writes.push(table)
      return { values: () => ({}) }
    },
  } as unknown as NodePgDatabase
  return { db, writes }
}

describe('resolve returns sources instead of persisting them', () => {
  test('result carries sources and subtitles and nothing is written', async () => {
    const { db, writes } = writeSpyDb()
    const provider: VideoSourceProvider = {
      id: 'a',
      resolveEpisode: async () => ({
        sources: [source('a')],
        subtitles: [track],
      }),
    }
    const registry = new ProviderRegistry([provider], db)

    const result = await registry.resolveAndPromote(request)

    expect(result.resolved).toBe(true)
    expect(result.sources.map((s) => s.provider)).toEqual(['a'])
    expect(result.subtitles).toEqual([track])
    expect(writes).toHaveLength(0)
  })

  test('without an episode row in the db it still resolves', async () => {
    const { db } = writeSpyDb()
    const registry = new ProviderRegistry(
      [
        {
          id: 'a',
          resolveEpisode: async () => ({
            sources: [source('a')],
            subtitles: [],
          }),
        },
      ],
      db
    )
    const result = await registry.resolveAndPromote(request)
    expect(result.resolved).toBe(true)
  })

  test('current() exposes late providers after the first snapshot', async () => {
    const slow = deferred<NormalizedVideoSource[]>()
    const registry = new ProviderRegistry([
      {
        id: 'fast',
        resolveEpisode: async () => ({
          sources: [source('fast')],
          subtitles: [],
        }),
      },
      {
        id: 'slow',
        resolveEpisode: async () => ({
          sources: await slow.promise,
          subtitles: [],
        }),
      },
    ])
    const handle = registry.startResolveAndPromote(request)

    const first = await handle.first
    expect(first.sources.map((s) => s.provider)).toEqual(['fast'])
    expect(handle.current().complete).toBe(false)

    slow.resolve([source('slow')])
    const full = await handle.full
    expect(full.sources.map((s) => s.provider)).toEqual(['fast', 'slow'])
    expect(handle.current().sources).toHaveLength(2)
    expect(handle.current().complete).toBe(true)
  })
})
