import { describe, expect, test } from 'bun:test'
import {
  MiruroFetchError,
  type MiruroFetchText,
} from '../src/libs/miruro/miruro-fetch.js'
import { MiruroProvider } from '../src/libs/video-providers/miruro-provider.js'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import type {
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from '../src/libs/video-providers/types.js'
import { createProviderServerHandler } from '../src/server/providerServer.js'

const buildKitStartHtml = (data: unknown): string =>
  `<html><body><script>kit.start(app, element, { node_ids: [0, 2], data: [{type:"data",data:${JSON.stringify(data)},uses:{}}] });</script></body></html>`

const buildResolveChunkHtml = (id: number, payload: unknown): string =>
  `<html><body><script>__sveltekit_jjd15k.resolve(${id}, () => ${JSON.stringify(payload)})</script></body></html>`

const buildWatchHtml = (options: {
  episodeNumber: number
  providers: Array<{
    provider: string
    servers: Array<{
      server: string
      headers?: Record<string, string>
      streams: Array<{ url: string; format: string; quality?: string }>
    }>
    subtitles?: Array<{ language: string; file: string; label?: string }>
  }>
  track?: 'ssub' | 'sub' | 'dub'
}): string =>
  buildResolveChunkHtml(1, {
    episodeNumber: options.episodeNumber,
    providerOrder: options.providers.map((p) => p.provider),
    tracks: [
      {
        track: options.track ?? 'ssub',
        providers: options.providers.map((p) => ({
          provider: p.provider,
          servers: p.servers,
          subtitles: p.subtitles ?? [],
        })),
      },
    ],
  })

const buildInfoHtml = (options: {
  token: string
  slug: string
  anilistId: string
  malId?: string
  titleRomaji?: string
  subCount?: number
  dubCount?: number
}): string =>
  buildKitStartHtml({
    detail: {
      id: options.token,
      title: {
        romaji: options.titleRomaji ?? 'Test Anime',
        english: options.titleRomaji ?? 'Test Anime',
        native: 'テストアニメ',
      },
      external_ids: {
        animeschedule: [options.slug],
        anilist: [options.anilistId],
        ...(options.malId ? { mal: [options.malId] } : {}),
      },
      episode_counts: {
        raw: null,
        sub: options.subCount ?? 12,
        dub: options.dubCount ?? 12,
      },
      format: 'TV',
      status: 'FINISHED',
      description: 'Test description',
    },
  })

const createMockFetchText = (
  routes: Record<string, string | (() => Response | Promise<Response>)>
): { fetchText: MiruroFetchText; requestedUrls: string[] } => {
  const requestedUrls: string[] = []
  const fetchText: MiruroFetchText = async (url) => {
    requestedUrls.push(url)
    const handler = routes[url]
    if (handler === undefined) {
      throw new MiruroFetchError('not_found', `not mocked: ${url}`)
    }
    if (typeof handler === 'function') {
      const response = await handler()
      if (!response.ok) {
        throw new MiruroFetchError('transient', `HTTP ${response.status}`)
      }
      return await response.text()
    }
    return handler
  }
  return { fetchText, requestedUrls }
}

describe('MiruroProvider', () => {
  test('matches exact anilistId directly from search cards without /info fetch and maps priorities', async () => {
    const searchUrl = 'https://miruro.tv/search?q=Frieren'
    const watchSubUrl =
      'https://miruro.tv/watch/tok-frieren/frieren?ep=1&audio=sub'
    const watchDubUrl =
      'https://miruro.tv/watch/tok-frieren/frieren?ep=1&audio=dub'

    const searchHtml = buildKitStartHtml({
      items: [
        {
          id: 'tok-wrong',
          title: { romaji: 'Frieren Special' },
          external_ids: {
            animeschedule: ['frieren-special'],
            anilist: ['999999'],
          },
        },
        {
          id: 'tok-frieren',
          title: { romaji: 'Sousou no Frieren' },
          external_ids: {
            animeschedule: ['frieren'],
            anilist: ['154587'],
            mal: ['52991'],
          },
        },
      ],
    })

    const subHtml = buildWatchHtml({
      episodeNumber: 1,
      track: 'ssub',
      providers: [
        {
          provider: 'sun',
          servers: [
            {
              server: 'kiwi',
              headers: { Referer: 'https://megacloud.tv/' },
              streams: [
                {
                  url: 'https://cdn.example.com/sub-sun-1.m3u8',
                  format: 'hls',
                  quality: '1080p',
                },
              ],
            },
            {
              server: 'backup',
              streams: [
                {
                  url: 'https://cdn.example.com/sub-sun-2.m3u8',
                  format: 'hls',
                  quality: '720p',
                },
              ],
            },
          ],
          subtitles: [
            {
              language: 'English',
              file: 'https://cdn.example.com/en.vtt',
            },
          ],
        },
        {
          provider: 'hop',
          servers: [
            {
              server: 'vid1',
              streams: [
                {
                  url: 'https://cdn.example.com/sub-hop.m3u8',
                  format: 'hls',
                  quality: '1080p',
                },
              ],
            },
          ],
        },
      ],
    })

    const dubHtml = buildWatchHtml({
      episodeNumber: 1,
      track: 'dub',
      providers: [
        {
          provider: 'bee',
          servers: [
            {
              server: 's1',
              streams: [
                {
                  url: 'https://cdn.example.com/dub-bee.m3u8',
                  format: 'hls',
                  quality: '1080p',
                },
              ],
            },
          ],
        },
        {
          provider: 'knob',
          servers: [
            {
              server: 'k1',
              streams: [
                {
                  url: 'https://cdn.example.com/dub-knob.m3u8',
                  format: 'hls',
                  quality: '720p',
                },
              ],
            },
          ],
        },
      ],
    })

    const { fetchText, requestedUrls } = createMockFetchText({
      [searchUrl]: searchHtml,
      [watchSubUrl]: subHtml,
      [watchDubUrl]: dubHtml,
    })

    const provider = new MiruroProvider({
      miruroOrigin: 'https://miruro.tv',
      fetchText,
    })

    const result = await provider.resolveEpisode({
      anilistId: 154587,
      malId: 52991,
      episodeNumber: 1,
      title: 'Frieren',
    })

    // No /info fetch needed since search card already carried exact anilistId
    expect(requestedUrls).toEqual([searchUrl, watchSubUrl, watchDubUrl])
    expect(result.sources).toHaveLength(4)

    const byProvider = new Map(result.sources.map((s) => [s.provider, s]))
    expect(byProvider.get('sun')?.priority).toBe(10)
    expect(byProvider.get('sun')?.audio).toBe('sub')
    expect(byProvider.get('hop')?.priority).toBe(40)
    expect(byProvider.get('bee')?.priority).toBe(50)
    expect(byProvider.get('bee')?.audio).toBe('dub')
    expect(byProvider.get('knob')?.priority).toBe(200)
    expect(result.subtitles).toEqual([
      {
        provider: 'sun',
        language: 'English',
        src: 'https://cdn.example.com/en.vtt',
      },
    ])
  })

  test('falls back to /info verification when search cards omit anilistId', async () => {
    const searchUrl = 'https://miruro.tv/search?q=One%20Piece'
    const infoWrongUrl = 'https://miruro.tv/info/tok-1/one-piece-film'
    const infoRightUrl = 'https://miruro.tv/info/tok-2/one-piece'
    const watchSubUrl = 'https://miruro.tv/watch/tok-2/one-piece?ep=1&audio=sub'

    // Note: extractMiruroCards traverses arrays via a LIFO stack, so placing
    // tok-2 before tok-1 ensures tok-1 (wrong anilistId) is checked first and
    // rejected before tok-2 (exact match) succeeds.
    const searchHtml = buildKitStartHtml({
      items: [
        {
          id: 'tok-2',
          title: { romaji: 'One Piece' },
          external_ids: { animeschedule: ['one-piece'] },
        },
        {
          id: 'tok-1',
          title: { romaji: 'One Piece Film' },
          external_ids: { animeschedule: ['one-piece-film'] },
        },
      ],
    })

    const { fetchText, requestedUrls } = createMockFetchText({
      [searchUrl]: searchHtml,
      [infoWrongUrl]: buildInfoHtml({
        token: 'tok-1',
        slug: 'one-piece-film',
        anilistId: '9999',
        malId: '9999',
      }),
      [infoRightUrl]: buildInfoHtml({
        token: 'tok-2',
        slug: 'one-piece',
        anilistId: '21',
        malId: '21',
      }),
      [watchSubUrl]: buildWatchHtml({
        episodeNumber: 1,
        track: 'ssub',
        providers: [
          {
            provider: 'sun',
            servers: [
              {
                server: 'kiwi',
                streams: [
                  {
                    url: 'https://cdn.example.com/op-1.m3u8',
                    format: 'hls',
                    quality: '1080p',
                  },
                ],
              },
            ],
          },
        ],
      }),
    })

    const provider = new MiruroProvider({
      fetchText,
    })

    const result = await provider.resolveEpisode({
      anilistId: 21,
      malId: 21,
      episodeNumber: 1,
      title: 'One Piece',
      preferredAudio: ['sub'],
    })

    expect(requestedUrls).toEqual([
      searchUrl,
      infoWrongUrl,
      infoRightUrl,
      watchSubUrl,
    ])
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.provider).toBe('sun')
  })

  test('rejects mismatched anilistId and never guesses by title string', async () => {
    const searchUrl = 'https://miruro.tv/search?q=Naruto'
    const infoUrl = 'https://miruro.tv/info/tok-other/naruto'

    const searchHtml = buildKitStartHtml({
      items: [
        {
          id: 'tok-other',
          title: { romaji: 'Naruto' },
          external_ids: { animeschedule: ['naruto'] },
        },
      ],
    })

    const { fetchText, requestedUrls } = createMockFetchText({
      [searchUrl]: searchHtml,
      [infoUrl]: buildInfoHtml({
        token: 'tok-other',
        slug: 'naruto',
        anilistId: '888888',
        malId: '888888',
        titleRomaji: 'Naruto',
      }),
    })

    const provider = new MiruroProvider({
      fetchText,
    })

    const result = await provider.resolveEpisode({
      anilistId: 20,
      malId: 20,
      episodeNumber: 1,
      title: 'Naruto',
    })

    expect(requestedUrls).toEqual([searchUrl, infoUrl])
    expect(result.sources).toEqual([])
    expect(result.subtitles).toEqual([])
  })

  test('partial audio resilience: sub succeeds when dub fails', async () => {
    const searchUrl = 'https://miruro.tv/search?q=Bocchi'
    const watchSubUrl =
      'https://miruro.tv/watch/tok-bocchi/bocchi?ep=3&audio=sub'
    const watchDubUrl =
      'https://miruro.tv/watch/tok-bocchi/bocchi?ep=3&audio=dub'

    const searchHtml = buildKitStartHtml({
      items: [
        {
          id: 'tok-bocchi',
          title: { romaji: 'Bocchi the Rock!' },
          external_ids: {
            animeschedule: ['bocchi'],
            anilist: ['130003'],
          },
        },
      ],
    })

    const { fetchText } = createMockFetchText({
      [searchUrl]: searchHtml,
      [watchSubUrl]: buildWatchHtml({
        episodeNumber: 3,
        track: 'ssub',
        providers: [
          {
            provider: 'sun',
            servers: [
              {
                server: 'kiwi',
                streams: [
                  {
                    url: 'https://cdn.example.com/bocchi-3.m3u8',
                    format: 'hls',
                    quality: '1080p',
                  },
                ],
              },
            ],
            subtitles: [
              {
                language: 'Spanish',
                file: 'https://cdn.example.com/es.vtt',
              },
            ],
          },
        ],
      }),
      [watchDubUrl]: () =>
        new Response(JSON.stringify({ error: 'dub unavailable' }), {
          status: 500,
        }),
    })

    const provider = new MiruroProvider({
      fetchText,
    })

    const result = await provider.resolveEpisode({
      anilistId: 130003,
      episodeNumber: 3,
      title: 'Bocchi',
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.audio).toBe('sub')
    expect(result.subtitles).toHaveLength(1)
  })

  test('catches PostgreSQL 42P01 undefined_table gracefully when miruro_title is absent', async () => {
    const searchUrl = 'https://miruro.tv/search?q=Gintama'
    const watchSubUrl = 'https://miruro.tv/watch/tok-gin/gintama?ep=1&audio=sub'

    const searchHtml = buildKitStartHtml({
      items: [
        {
          id: 'tok-gin',
          title: { romaji: 'Gintama' },
          external_ids: {
            animeschedule: ['gintama'],
            anilist: ['918'],
          },
        },
      ],
    })

    const { fetchText } = createMockFetchText({
      [searchUrl]: searchHtml,
      [watchSubUrl]: buildWatchHtml({
        episodeNumber: 1,
        track: 'ssub',
        providers: [
          {
            provider: 'sun',
            servers: [
              {
                server: 'kiwi',
                streams: [
                  {
                    url: 'https://cdn.example.com/gin-1.m3u8',
                    format: 'hls',
                    quality: '1080p',
                  },
                ],
              },
            ],
          },
        ],
      }),
    })

    const undefinedTableError = Object.assign(
      new Error('relation "miruro_title" does not exist'),
      { code: '42P01' }
    )
    const mockDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              throw undefinedTableError
            },
          }),
        }),
      }),
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: async () => {
            throw undefinedTableError
          },
        }),
      }),
    }

    const provider = new MiruroProvider({
      fetchText,
      db: mockDb as never,
    })

    const result = await provider.resolveEpisode({
      anilistId: 918,
      episodeNumber: 1,
      title: 'Gintama',
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.provider).toBe('sun')
  })

  test('resolves with anilistId: null using malId exact match on /info and caches by malId', async () => {
    const searchUrl = 'https://miruro.tv/search?q=Monster'
    const infoWrongUrl = 'https://miruro.tv/info/tok-other/monster-special'
    const infoRightUrl = 'https://miruro.tv/info/tok-monster/monster'
    const watchSub1Url =
      'https://miruro.tv/watch/tok-monster/monster?ep=1&audio=sub'
    const watchSub2Url =
      'https://miruro.tv/watch/tok-monster/monster?ep=2&audio=sub'

    const searchHtml = buildKitStartHtml({
      items: [
        {
          id: 'tok-monster',
          title: { romaji: 'Monster' },
          external_ids: { animeschedule: ['monster'] },
        },
        {
          id: 'tok-other',
          title: { romaji: 'Monster Special' },
          external_ids: { animeschedule: ['monster-special'] },
        },
      ],
    })

    const infoWithoutAnilistHtml = buildKitStartHtml({
      detail: {
        id: 'tok-monster',
        title: {
          romaji: 'Monster',
          english: 'Monster',
          native: 'モンスター',
        },
        external_ids: {
          animeschedule: ['monster'],
          mal: ['19'],
        },
        episode_counts: { raw: null, sub: 74, dub: 74 },
        format: 'TV',
        status: 'FINISHED',
        description: 'Classic thriller',
      },
    })

    let insertCalled = false
    const mockDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
      insert: () => {
        insertCalled = true
        return {
          values: () => ({
            onConflictDoUpdate: async () => {},
          }),
        }
      },
    }

    const { fetchText, requestedUrls } = createMockFetchText({
      [searchUrl]: searchHtml,
      [infoWrongUrl]: buildInfoHtml({
        token: 'tok-other',
        slug: 'monster-special',
        anilistId: '99999',
        malId: '99999',
      }),
      [infoRightUrl]: infoWithoutAnilistHtml,
      [watchSub1Url]: buildWatchHtml({
        episodeNumber: 1,
        track: 'ssub',
        providers: [
          {
            provider: 'sun',
            servers: [
              {
                server: 'kiwi',
                streams: [
                  {
                    url: 'https://cdn.example.com/monster-1.m3u8',
                    format: 'hls',
                    quality: '1080p',
                  },
                ],
              },
            ],
          },
        ],
      }),
      [watchSub2Url]: buildWatchHtml({
        episodeNumber: 2,
        track: 'ssub',
        providers: [
          {
            provider: 'sun',
            servers: [
              {
                server: 'kiwi',
                streams: [
                  {
                    url: 'https://cdn.example.com/monster-2.m3u8',
                    format: 'hls',
                    quality: '1080p',
                  },
                ],
              },
            ],
          },
        ],
      }),
    })

    const provider = new MiruroProvider({
      fetchText,
      db: mockDb as never,
    })

    const result1 = await provider.resolveEpisode({
      anilistId: null,
      malId: 19,
      episodeNumber: 1,
      title: 'Monster',
      preferredAudio: ['sub'],
    })

    expect(result1.sources).toHaveLength(1)
    expect(result1.sources[0]?.provider).toBe('sun')
    expect(insertCalled).toBe(false)
    expect(requestedUrls).toEqual([
      searchUrl,
      infoWrongUrl,
      infoRightUrl,
      watchSub1Url,
    ])

    // Second episode should hit mal:19 in-memory cache without searching again
    const result2 = await provider.resolveEpisode({
      anilistId: null,
      malId: 19,
      episodeNumber: 2,
      title: 'Monster',
      preferredAudio: ['sub'],
    })
    expect(result2.sources).toHaveLength(1)
    expect(requestedUrls).toEqual([
      searchUrl,
      infoWrongUrl,
      infoRightUrl,
      watchSub1Url,
      watchSub2Url,
    ])
  })

  test('tries synonym search query when primary title search yields no match', async () => {
    const primarySearchUrl =
      'https://miruro.tv/search?q=Kami%20no%20Tou%3A%20Koubou-sen'
    const synonymSearchUrl =
      'https://miruro.tv/search?q=Tower%20of%20God%20Season%202'
    const watchSubUrl =
      'https://miruro.tv/watch/tok-tog2/tower-of-god-s2?ep=1&audio=sub'

    const emptySearchHtml = buildKitStartHtml({ items: [] })
    const synonymSearchHtml = buildKitStartHtml({
      items: [
        {
          id: 'tok-tog2',
          title: { romaji: 'Tower of God Season 2' },
          external_ids: {
            animeschedule: ['tower-of-god-s2'],
            mal: ['52635'],
          },
        },
      ],
    })

    const { fetchText, requestedUrls } = createMockFetchText({
      [primarySearchUrl]: emptySearchHtml,
      [synonymSearchUrl]: synonymSearchHtml,
      [watchSubUrl]: buildWatchHtml({
        episodeNumber: 1,
        track: 'ssub',
        providers: [
          {
            provider: 'sun',
            servers: [
              {
                server: 'kiwi',
                streams: [
                  {
                    url: 'https://cdn.example.com/tog2-1.m3u8',
                    format: 'hls',
                    quality: '1080p',
                  },
                ],
              },
            ],
          },
        ],
      }),
    })

    const provider = new MiruroProvider({
      fetchText,
    })

    const result = await provider.resolveEpisode({
      anilistId: null,
      malId: 52635,
      episodeNumber: 1,
      title: 'Kami no Tou: Koubou-sen',
      synonyms: ['Kami no Tou: Koubou-sen', '神之塔', 'Tower of God Season 2'],
      preferredAudio: ['sub'],
    })

    expect(requestedUrls).toEqual([
      primarySearchUrl,
      synonymSearchUrl,
      watchSubUrl,
    ])
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.provider).toBe('sun')
  })
})

describe('ProviderRegistry', () => {
  test('isolates failing providers with Promise.allSettled and merges results', async () => {
    const failingProvider: VideoSourceProvider = {
      id: 'broken',
      async resolveEpisode(): Promise<VideoProviderResult> {
        throw new Error('upstream 502')
      },
    }

    const workingProvider: VideoSourceProvider = {
      id: 'miruro',
      async resolveEpisode(
        _lookup: VideoProviderLookup
      ): Promise<VideoProviderResult> {
        return {
          sources: [
            {
              provider: 'sun',
              serverName: 'kiwi',
              audio: 'sub',
              format: 'hls',
              quality: '1080p',
              src: 'sealed-token',
              headers: null,
              priority: 10,
              audioLanguage: 'ja',
              hardsubLanguage: null,
            },
          ],
          subtitles: [
            {
              provider: 'sun',
              language: 'English',
              src: 'https://cdn.example.com/en.vtt',
            },
          ],
        }
      },
    }

    const registry = new ProviderRegistry([failingProvider, workingProvider])
    const result = await registry.resolveAll({
      anilistId: 154587,
      malId: 52991,
      episodeNumber: 1,
      title: 'Frieren',
    })

    expect(result.sources).toHaveLength(1)
    expect(result.subtitles).toHaveLength(1)
    expect(result.providers).toEqual(['miruro'])
  })

  test('resolveAndPromote passes anilistId: null and loads synonyms gracefully when anilistId is absent', async () => {
    const capturedLookups: VideoProviderLookup[] = []
    const capturingProvider: VideoSourceProvider = {
      id: 'capture',
      async resolveEpisode(
        lookup: VideoProviderLookup
      ): Promise<VideoProviderResult> {
        capturedLookups.push(lookup)
        return { sources: [], subtitles: [] }
      },
    }

    let selectCount = 0
    const mockDb = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => {
              selectCount += 1
              // 1: animeExternalIds -> no anilistId
              if (selectCount === 1) return []
              // 2: anime -> title + titleEnglish
              if (selectCount === 2) {
                return [
                  {
                    title: 'Kami no Tou: Koubou-sen',
                    titleEnglish: 'Tower of God Season 2',
                  },
                ]
              }
              // 3: animeTitleSynonym -> returns synonyms
              if (selectCount === 3) {
                return [{ title: 'Tower of God 2nd Season' }]
              }
              // 4: episode -> returns episode id
              return [{ id: 42 }]
            },
          }),
        }),
      }),
    }

    const registry = new ProviderRegistry([capturingProvider], mockDb as never)
    const result = await registry.resolveAndPromote({
      malId: 52635,
      episodeNumber: 1,
    })

    expect(result.resolved).toBe(false)
    expect(capturedLookups[0]).toEqual({
      anilistId: null,
      malId: 52635,
      episodeNumber: 1,
      title: 'Kami no Tou: Koubou-sen',
      synonyms: ['Tower of God Season 2', 'Tower of God 2nd Season'],
    })
  })
})

describe('createProviderServerHandler', () => {
  test('GET /health returns 200 with ok and providers', async () => {
    const handler = createProviderServerHandler({
      providerIds: ['miruro'],
      resolve: async () => ({
        resolved: false,
        sourcesPromoted: 0,
        subtitlesPromoted: 0,
        providers: [],
        complete: true,
        pendingProviders: [],
        sources: [],
        subtitles: [],
      }),
    })

    const response = await handler(new Request('http://localhost/health'))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      providers: ['miruro'],
    })
  })

  test('POST /v1/resolve enforces Bearer secret (401 on missing or wrong token)', async () => {
    const handler = createProviderServerHandler({
      providerIds: ['miruro'],
      secret: 'super-secret-token',
      resolve: async () => ({
        resolved: true,
        sourcesPromoted: 2,
        subtitlesPromoted: 1,
        providers: ['miruro'],
        complete: true,
        pendingProviders: [],
        sources: [],
        subtitles: [],
      }),
    })

    const payload = JSON.stringify({ malId: 52991, episodeNumber: 1 })

    const missingAuth = await handler(
      new Request('http://localhost/v1/resolve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      })
    )
    expect(missingAuth.status).toBe(401)

    const wrongAuth = await handler(
      new Request('http://localhost/v1/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer wrong-token',
        },
        body: payload,
      })
    )
    expect(wrongAuth.status).toBe(401)

    const validAuth = await handler(
      new Request('http://localhost/v1/resolve', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer super-secret-token',
        },
        body: payload,
      })
    )
    expect(validAuth.status).toBe(200)
    expect(await validAuth.json()).toEqual({
      resolved: true,
      sourcesPromoted: 2,
      subtitlesPromoted: 1,
      providers: ['miruro'],
      complete: true,
      pendingProviders: [],
      sources: [],
      subtitles: [],
    })
  })

  test('POST /v1/resolve returns 400 on invalid JSON or invalid payload fields', async () => {
    const handler = createProviderServerHandler({
      providerIds: ['miruro'],
      resolve: async () => ({
        resolved: true,
        sourcesPromoted: 1,
        subtitlesPromoted: 0,
        providers: ['miruro'],
        complete: true,
        pendingProviders: [],
        sources: [],
        subtitles: [],
      }),
    })

    const invalidCases = [
      'not-json',
      JSON.stringify({ malId: 0, episodeNumber: 1 }),
      JSON.stringify({ malId: 10, episodeNumber: -1 }),
      JSON.stringify({ malId: 10.5, episodeNumber: 1 }),
      JSON.stringify({ malId: 10, episodeNumber: 1, anilistId: 0 }),
      JSON.stringify({ malId: 10, episodeNumber: 1, episodeId: -5 }),
      JSON.stringify({ malId: 10, episodeNumber: 1, title: 123 }),
      JSON.stringify({ malId: 10, episodeNumber: 1, forceRefresh: 'yes' }),
    ]

    for (const body of invalidCases) {
      const response = await handler(
        new Request('http://localhost/v1/resolve', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        })
      )
      expect(response.status).toBe(400)
    }
  })

  test('POST /v1/resolve coalesces concurrent in-flight requests (singleflight)', async () => {
    let resolveCalls = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    const handler = createProviderServerHandler({
      providerIds: ['miruro'],
      resolve: async () => {
        resolveCalls += 1
        await gate
        return {
          resolved: true,
          sourcesPromoted: 3,
          subtitlesPromoted: 2,
          providers: ['miruro'],
          complete: true,
          pendingProviders: [],
          sources: [],
          subtitles: [],
        }
      },
    })

    const makeRequest = () =>
      handler(
        new Request('http://localhost/v1/resolve', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ malId: 52991, episodeNumber: 1 }),
        })
      )

    const p1 = makeRequest()
    const p2 = makeRequest()
    release()

    const [r1, r2] = await Promise.all([p1, p2])
    expect(resolveCalls).toBe(1)
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(await r1.json()).toEqual({
      resolved: true,
      sourcesPromoted: 3,
      subtitlesPromoted: 2,
      providers: ['miruro'],
      complete: true,
      pendingProviders: [],
      sources: [],
      subtitles: [],
    })
    expect(await r2.json()).toEqual({
      resolved: true,
      sourcesPromoted: 3,
      subtitlesPromoted: 2,
      providers: ['miruro'],
      complete: true,
      pendingProviders: [],
      sources: [],
      subtitles: [],
    })
  })

  test('POST /v1/resolve caches negative results with TTL and bypasses when forceRefresh is true', async () => {
    let nowMs = 1_000_000
    let resolveCalls = 0

    const handler = createProviderServerHandler({
      providerIds: ['miruro'],
      negativeCacheTtlMs: 300_000,
      now: () => nowMs,
      resolve: async () => {
        resolveCalls += 1
        return {
          resolved: false,
          sourcesPromoted: 0,
          subtitlesPromoted: 0,
          providers: [],
          complete: true,
          pendingProviders: [],
          sources: [],
          subtitles: [],
        }
      },
    })

    const post = (body: Record<string, unknown>) =>
      handler(
        new Request('http://localhost/v1/resolve', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      )

    // First call hits resolver and populates negative cache
    const first = await post({ malId: 123, episodeNumber: 4 })
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({
      resolved: false,
      sourcesPromoted: 0,
      subtitlesPromoted: 0,
      providers: [],
      complete: true,
      pendingProviders: [],
      sources: [],
      subtitles: [],
    })
    expect(resolveCalls).toBe(1)

    // Second call within cooldown returns cached negative response
    nowMs += 60_000
    const second = await post({ malId: 123, episodeNumber: 4 })
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({
      resolved: false,
      cached: true,
      sourcesPromoted: 0,
      subtitlesPromoted: 0,
      complete: true,
      pendingProviders: [],
      sources: [],
      subtitles: [],
    })
    expect(resolveCalls).toBe(1)

    // forceRefresh: true bypasses negative cache
    const forced = await post({
      malId: 123,
      episodeNumber: 4,
      forceRefresh: true,
    })
    expect(forced.status).toBe(200)
    expect(resolveCalls).toBe(2)

    // After TTL expires, resolver is called again
    nowMs += 300_001
    const afterExpiry = await post({ malId: 123, episodeNumber: 4 })
    expect(afterExpiry.status).toBe(200)
    expect(resolveCalls).toBe(3)
  })
})
