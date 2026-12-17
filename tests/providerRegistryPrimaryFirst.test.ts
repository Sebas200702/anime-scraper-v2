import { describe, expect, test } from 'bun:test'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import type {
  NormalizedVideoSource,
  SubtitleProvider,
  VideoSourceProvider,
} from '../src/libs/video-providers/types.js'
import { createProviderServerHandler } from '../src/server/providerServer.js'

const source = (
  provider: string,
  audio: 'sub' | 'dub' = 'sub',
  priority = 10
): NormalizedVideoSource => ({
  provider,
  serverName: 'S',
  audio,
  format: 'hls',
  quality: null,
  src: `https://cdn.example.com/${provider}-${audio}-${priority}.m3u8`,
  headers: null,
  priority,
  audioLanguage: 'ja',
  hardsubLanguage: null,
})

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const stub = (
  id: string,
  work: () => Promise<NormalizedVideoSource[]>
): VideoSourceProvider => ({
  id,
  resolveEpisode: async () => ({ sources: await work(), subtitles: [] }),
})

const fakeDb = () => {
  const inserts: { table: unknown; rows: unknown[] }[] = []
  const chain: Record<string, unknown> = {}
  for (const name of ['from', 'where', 'limit']) chain[name] = () => chain
  chain.then = (resolve: (rows: unknown[]) => void) => resolve([])
  const db = {
    select: () => chain,
    insert: (table: unknown) => ({
      values: (rows: unknown[]) => {
        inserts.push({ table, rows })
        return {
          onConflictDoUpdate: () => Promise.resolve(),
          onConflictDoNothing: () => Promise.resolve(),
        }
      },
    }),
  } as unknown as NodePgDatabase
  return { db, inserts }
}

const request = {
  malId: 1,
  anilistId: 1,
  title: 'T',
  episodeId: 5,
  episodeNumber: 1,
}

describe('primary-first resolve', () => {
  test("'first' returns once a fast provider promotes while a slow one is pending", async () => {
    const slow = deferred<NormalizedVideoSource[]>()
    const { db, inserts } = fakeDb()
    const registry = new ProviderRegistry(
      [
        stub('fast', async () => [source('fast')]),
        stub('slow', () => slow.promise),
      ],
      db
    )
    const result = await registry.resolveAndPromote(request, { mode: 'first' })
    expect(result.resolved).toBe(true)
    expect(result.complete).toBe(false)
    expect(result.pendingProviders).toEqual(['slow'])
    expect(result.providers).toEqual(['fast'])
    expect(result.sources.map((s) => s.provider)).toEqual(['fast'])
    expect(inserts).toHaveLength(0)
    slow.resolve([source('slow')])
  })

  test("'all' (default) waits for every provider", async () => {
    const slow = deferred<NormalizedVideoSource[]>()
    const registry = new ProviderRegistry([
      stub('fast', async () => [source('fast')]),
      stub('slow', () => slow.promise),
    ])
    let settled = false
    const pendingResult = registry.resolveAndPromote(request).then((result) => {
      settled = true
      return result
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(settled).toBe(false)
    slow.resolve([source('slow')])
    const result = await pendingResult
    expect(result).toMatchObject({
      resolved: true,
      sourcesPromoted: 2,
      complete: true,
      pendingProviders: [],
      providers: ['fast', 'slow'],
    })
  })

  test('zero sources everywhere resolves false and complete in first mode', async () => {
    const registry = new ProviderRegistry([
      stub('a', async () => []),
      stub('b', async () => {
        throw new Error('boom')
      }),
    ])
    const result = await registry.resolveAndPromote(request, { mode: 'first' })
    expect(result).toMatchObject({
      resolved: false,
      complete: true,
      pendingProviders: [],
    })
  })

  test('sources are deduped by provider+audio and never inserted', async () => {
    const { db, inserts } = fakeDb()
    const registry = new ProviderRegistry(
      [
        stub('a', async () => [
          source('a', 'sub', 20),
          source('a', 'sub', 5),
          source('a', 'dub'),
        ]),
        stub('b', async () => []),
      ],
      db
    )
    const result = await registry.resolveAndPromote(request)
    expect(inserts).toHaveLength(0)
    expect(result.sources).toHaveLength(2)
    expect(result.sourcesPromoted).toBe(2)
  })

  test('subtitle providers contribute on their own settle', async () => {
    const { db, inserts } = fakeDb()
    const subtitleProvider: SubtitleProvider = {
      id: 'subs',
      resolveSubtitles: async () => [
        { language: 'en', src: 'https://s.example.com/a.vtt' },
        { language: 'en', src: 'https://s.example.com/a.vtt' },
      ],
    } as unknown as SubtitleProvider
    const registry = new ProviderRegistry(
      [stub('a', async () => [source('a')])],
      db,
      [subtitleProvider]
    )
    const result = await registry.resolveAndPromote(request)
    expect(result.subtitlesPromoted).toBe(1)
    expect(result.subtitles).toHaveLength(1)
    expect(inserts).toHaveLength(0)
  })
})

describe('resolve server mode', () => {
  const post = (
    handler: (request: Request) => Promise<Response>,
    body: Record<string, unknown>
  ) =>
    handler(
      new Request('http://localhost/v1/resolve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    )

  const result = (resolved: boolean, complete: boolean) => ({
    resolved,
    sourcesPromoted: resolved ? 1 : 0,
    subtitlesPromoted: 0,
    providers: resolved ? ['a'] : [],
    complete,
    pendingProviders: complete ? [] : ['slow'],
    sources: [],
    subtitles: [],
  })

  test('rejects an invalid mode with 400', async () => {
    const handler = createProviderServerHandler({
      providerIds: [],
      resolve: async () => result(false, true),
    })
    const response = await post(handler, {
      malId: 1,
      episodeNumber: 1,
      mode: 'fast',
    })
    expect(response.status).toBe(400)
  })

  test('joiners pick the first or full promise; negative cache only on full', async () => {
    const first = deferred<ReturnType<typeof result>>()
    const full = deferred<ReturnType<typeof result>>()
    let starts = 0
    let latest = result(false, false)
    const handler = createProviderServerHandler({
      providerIds: [],
      resolve: async () => result(false, true),
      start: () => {
        starts += 1
        return {
          first: first.promise,
          full: full.promise,
          current: () => latest,
        }
      },
    })
    const firstCall = post(handler, {
      malId: 1,
      episodeNumber: 1,
      mode: 'first',
    })
    const allCall = post(handler, { malId: 1, episodeNumber: 1 })
    latest = result(true, false)
    first.resolve(latest)
    const firstBody = await (await firstCall).json()
    expect(firstBody).toMatchObject({
      resolved: true,
      complete: false,
      pendingProviders: ['slow'],
    })
    expect(starts).toBe(1)
    latest = result(true, true)
    full.resolve(latest)
    expect(await (await allCall).json()).toMatchObject({
      resolved: true,
      complete: true,
      pendingProviders: [],
    })
  })

  test('negative cache is written when the full resolve ends with nothing', async () => {
    let starts = 0
    const handler = createProviderServerHandler({
      providerIds: [],
      resolve: async () => result(false, true),
      start: () => {
        starts += 1
        const promise = Promise.resolve(result(false, true))
        return {
          first: promise,
          full: promise,
          current: () => result(false, true),
        }
      },
    })
    await post(handler, { malId: 2, episodeNumber: 1, mode: 'first' })
    const cached = await post(handler, { malId: 2, episodeNumber: 1 })
    expect(await cached.json()).toMatchObject({ cached: true })
    expect(starts).toBe(1)
  })
})
