import { describe, expect, test } from 'bun:test'
import { OpenSubtitlesProvider } from '../src/libs/video-providers/opensubtitles-provider.js'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import type {
  SubtitleProvider,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
} from '../src/libs/video-providers/types.js'
import { createProviderServerHandler } from '../src/server/providerServer.js'

const createMockFetch = (
  routes: Record<string, () => Response | Promise<Response>>
): { fetchImpl: typeof fetch; requestedUrls: string[] } => {
  const requestedUrls: string[] = []
  const fetchImpl = (async (
    input: string | URL | Request
  ): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    requestedUrls.push(url)

    const handler = routes[url]
    if (handler === undefined) {
      return new Response('Not Found', { status: 404 })
    }
    return handler()
  }) as typeof fetch

  return { fetchImpl, requestedUrls }
}

describe('OpenSubtitlesProvider', () => {
  test('resolves mal_id -> imdb_id via AniZip and hits in-memory cache on subsequent calls', async () => {
    const aniZipUrl = 'https://ani.test/mappings?mal_id=52991'
    const subsEp1Url = 'https://os.test/subtitles/series/tt22248376:1:1.json'
    const subsEp2Url = 'https://os.test/subtitles/series/tt22248376:1:2.json'

    const { fetchImpl, requestedUrls } = createMockFetch({
      [aniZipUrl]: () =>
        new Response(
          JSON.stringify({
            mappings: { imdb_id: 'tt22248376', mal_id: 52991, type: 'TV' },
            episodes: {
              '1': { seasonNumber: 1, episodeNumber: 1 },
              '2': { seasonNumber: 1, episodeNumber: 2 },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      [subsEp1Url]: () =>
        new Response(
          JSON.stringify({
            subtitles: [
              {
                lang: 'eng',
                url: 'https://subs.example.com/ep1-en.srt',
                SubEncoding: 'UTF-8',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      [subsEp2Url]: () =>
        new Response(
          JSON.stringify({
            subtitles: [
              {
                lang: 'spa',
                url: 'https://subs.example.com/ep2-es.srt',
                SubEncoding: 'UTF-8',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const provider = new OpenSubtitlesProvider({
      fetchImpl,
      aniZipBaseUrl: 'https://ani.test',
      openSubtitlesBaseUrl: 'https://os.test',
    })

    expect(provider.id).toBe('opensubtitles')

    const imdbId1 = await provider.resolveImdbId(52991)
    const imdbId2 = await provider.resolveImdbId(52991)
    expect(imdbId1).toBe('tt22248376')
    expect(imdbId2).toBe('tt22248376')

    const ep1 = await provider.resolveSubtitles({
      malId: 52991,
      episodeNumber: 1,
    })
    const ep2 = await provider.resolveSubtitles({
      malId: 52991,
      episodeNumber: 2,
    })

    expect(ep1).toEqual([
      {
        provider: 'opensubtitles',
        language: 'en',
        src: 'https://subs.example.com/ep1-en.srt',
      },
    ])
    expect(ep2).toEqual([
      {
        provider: 'opensubtitles',
        language: 'es',
        src: 'https://subs.example.com/ep2-es.srt',
      },
    ])

    // AniZip was only requested once despite 4 lookups for malId 52991
    expect(requestedUrls).toEqual([aniZipUrl, subsEp1Url, subsEp2Url])
  })

  test('maps ISO-639-2 codes to canonical BCP-47 and deduplicates 1 per language preferring UTF-8 and https:// URLs', async () => {
    const aniZipUrl = 'https://ani.test/mappings?mal_id=21'
    const subsUrl = 'https://os.test/subtitles/series/tt0388629:2:5.json'

    const { fetchImpl } = createMockFetch({
      [aniZipUrl]: () =>
        new Response(JSON.stringify({ mappings: { imdb_id: 'tt0388629' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      [subsUrl]: () =>
        new Response(
          JSON.stringify({
            subtitles: [
              // Non-UTF-8 appears first for eng, UTF-8 appears second -> UTF-8 wins
              {
                lang: 'eng',
                url: 'https://subs.example.com/en-cp1252.srt',
                SubEncoding: 'CP1252',
              },
              {
                lang: 'eng',
                url: 'https://subs.example.com/en-utf8.srt',
                SubEncoding: 'UTF-8',
              },
              // Second UTF-8 for eng should not overwrite the first UTF-8
              {
                lang: 'eng',
                url: 'https://subs.example.com/en-utf8-second.srt',
                SubEncoding: 'UTF-8',
              },
              // Non-https URL should be skipped
              {
                lang: 'spa',
                url: 'http://insecure.example.com/es.srt',
                SubEncoding: 'UTF-8',
              },
              {
                lang: 'spa',
                url: 'https://subs.example.com/es-cp1252.srt',
                SubEncoding: 'CP1252',
              },
              // Synonyms fra & fre both map to 'fr' -> UTF-8 from fre wins over CP1252 from fra
              {
                lang: 'fra',
                url: 'https://subs.example.com/fr-cp1252.srt',
                SubEncoding: 'CP1252',
              },
              {
                lang: 'fre',
                url: 'https://subs.example.com/fr-utf8.srt',
                SubEncoding: 'UTF-8',
              },
              // Brazilian Portuguese vs Portuguese
              {
                lang: 'pob',
                url: 'https://subs.example.com/pt-br.srt',
                SubEncoding: 'UTF-8',
              },
              {
                lang: 'por',
                url: 'https://subs.example.com/pt.srt',
                SubEncoding: 'UTF-8',
              },
              // Traditional Chinese vs Chinese
              {
                lang: 'zht',
                url: 'https://subs.example.com/zh-tw.srt',
                SubEncoding: 'UTF-8',
              },
              {
                lang: 'chi',
                url: 'https://subs.example.com/zh.srt',
                SubEncoding: 'UTF-8',
              },
              // German, Dutch, Unknown fallback
              {
                lang: 'ger',
                url: 'https://subs.example.com/de.srt',
                SubEncoding: 'UTF-8',
              },
              {
                lang: 'dut',
                url: 'https://subs.example.com/nl.srt',
                SubEncoding: 'UTF-8',
              },
              {
                lang: 'SWE',
                url: 'https://subs.example.com/swe.srt',
                SubEncoding: 'UTF-8',
              },
              // Empty url or empty lang ignored
              {
                lang: 'ita',
                url: '',
                SubEncoding: 'UTF-8',
              },
              {
                lang: '',
                url: 'https://subs.example.com/empty-lang.srt',
                SubEncoding: 'UTF-8',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const provider = new OpenSubtitlesProvider({
      fetchImpl,
      aniZipBaseUrl: 'https://ani.test',
      openSubtitlesBaseUrl: 'https://os.test',
    })

    const tracks = await provider.resolveSubtitles({
      malId: 21,
      season: 2,
      episodeNumber: 5,
    })

    expect(tracks).toEqual([
      {
        provider: 'opensubtitles',
        language: 'en',
        src: 'https://subs.example.com/en-utf8.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'es',
        src: 'https://subs.example.com/es-cp1252.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'fr',
        src: 'https://subs.example.com/fr-utf8.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'pt-BR',
        src: 'https://subs.example.com/pt-br.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'pt',
        src: 'https://subs.example.com/pt.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'zh-TW',
        src: 'https://subs.example.com/zh-tw.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'zh',
        src: 'https://subs.example.com/zh.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'de',
        src: 'https://subs.example.com/de.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'nl',
        src: 'https://subs.example.com/nl.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'sv',
        src: 'https://subs.example.com/swe.srt',
      },
    ])
  })

  test('returns empty array gracefully on missing/invalid IMDB ID, HTTP 404, or network error', async () => {
    const { fetchImpl } = createMockFetch({
      // Missing imdb_id
      'https://ani.test/mappings?mal_id=100': () =>
        new Response(JSON.stringify({ mappings: { mal_id: 100 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      // Invalid imdb_id format
      'https://ani.test/mappings?mal_id=101': () =>
        new Response(JSON.stringify({ mappings: { imdb_id: 'invalid-id' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      // Valid imdb_id, but OpenSubtitles returns 404
      'https://ani.test/mappings?mal_id=102': () =>
        new Response(
          JSON.stringify({
            mappings: { imdb_id: 'tt1234567', type: 'TV' },
            episodes: { '1': { seasonNumber: 1, episodeNumber: 1 } },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        ),
      'https://os.test/subtitles/series/tt1234567:1:1.json': () =>
        new Response('Not Found', { status: 404 }),
      // Network error on AniZip
      'https://ani.test/mappings?mal_id=103': () => {
        throw new Error('ECONNREFUSED')
      },
      // Valid imdb_id, network error on OpenSubtitles
      'https://ani.test/mappings?mal_id=104': () =>
        new Response(
          JSON.stringify({
            mappings: { imdb_id: 'tt7654321', type: 'TV' },
            episodes: { '1': { seasonNumber: 1, episodeNumber: 1 } },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        ),
      'https://os.test/subtitles/series/tt7654321:1:1.json': () => {
        throw new Error('ETIMEDOUT')
      },
    })

    const provider = new OpenSubtitlesProvider({
      fetchImpl,
      aniZipBaseUrl: 'https://ani.test',
      openSubtitlesBaseUrl: 'https://os.test',
    })

    expect(
      await provider.resolveSubtitles({ malId: 100, episodeNumber: 1 })
    ).toEqual([])
    expect(
      await provider.resolveSubtitles({ malId: 101, episodeNumber: 1 })
    ).toEqual([])
    expect(
      await provider.resolveSubtitles({ malId: 102, episodeNumber: 1 })
    ).toEqual([])
    expect(
      await provider.resolveSubtitles({ malId: 103, episodeNumber: 1 })
    ).toEqual([])
    expect(
      await provider.resolveSubtitles({ malId: 104, episodeNumber: 1 })
    ).toEqual([])
  })

  test('maps Season 2 episodes using AniZip seasonNumber/episodeNumber instead of guessing season 1', async () => {
    const aniZipUrl = 'https://ani.test/mappings?mal_id=51009'
    const subsS2E1Url = 'https://os.test/subtitles/series/tt12343534:2:1.json'
    const { fetchImpl, requestedUrls } = createMockFetch({
      [aniZipUrl]: () =>
        new Response(
          JSON.stringify({
            mappings: { imdb_id: 'tt12343534', type: 'TV' },
            episodes: { '1': { seasonNumber: 2, episodeNumber: 1 } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      [subsS2E1Url]: () =>
        new Response(
          JSON.stringify({
            subtitles: [
              {
                lang: 'spa',
                url: 'https://subs.example.com/jjk-s2e1-es.srt',
                SubEncoding: 'UTF-8',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const provider = new OpenSubtitlesProvider({
      fetchImpl,
      aniZipBaseUrl: 'https://ani.test',
      openSubtitlesBaseUrl: 'https://os.test',
    })

    const tracks = await provider.resolveSubtitles({
      malId: 51009,
      episodeNumber: 1,
    })
    expect(requestedUrls).toEqual([aniZipUrl, subsS2E1Url])
    expect(tracks).toEqual([
      {
        provider: 'opensubtitles',
        language: 'es',
        src: 'https://subs.example.com/jjk-s2e1-es.srt',
      },
    ])
  })

  test('maps MOVIE entries to /subtitles/movie/<imdb>.json and skips episode > 1, specials, and unmapped episodes', async () => {
    const { fetchImpl, requestedUrls } = createMockFetch({
      'https://ani.test/mappings?mal_id=48561': () =>
        new Response(
          JSON.stringify({
            mappings: { imdb_id: 'tt14331144', type: 'MOVIE' },
            episodes: { '1': { seasonNumber: 0, episodeNumber: 2 } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      'https://os.test/subtitles/movie/tt14331144.json': () =>
        new Response(
          JSON.stringify({
            subtitles: [
              {
                lang: 'eng',
                url: 'https://subs.example.com/jjk0-en.srt',
                SubEncoding: 'UTF-8',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      'https://ani.test/mappings?mal_id=999': () =>
        new Response(
          JSON.stringify({
            mappings: { imdb_id: 'tt9999999', type: 'OVA' },
            episodes: { '1': { seasonNumber: 0, episodeNumber: 1 } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const provider = new OpenSubtitlesProvider({
      fetchImpl,
      aniZipBaseUrl: 'https://ani.test',
      openSubtitlesBaseUrl: 'https://os.test',
    })

    expect(
      await provider.resolveSubtitles({ malId: 48561, episodeNumber: 1 })
    ).toEqual([
      {
        provider: 'opensubtitles',
        language: 'en',
        src: 'https://subs.example.com/jjk0-en.srt',
      },
    ])
    expect(
      await provider.resolveSubtitles({ malId: 48561, episodeNumber: 2 })
    ).toEqual([])
    expect(
      await provider.resolveSubtitles({ malId: 999, episodeNumber: 1 })
    ).toEqual([])
    expect(
      await provider.resolveSubtitles({ malId: 999, episodeNumber: 99 })
    ).toEqual([])
    expect(requestedUrls).toEqual([
      'https://ani.test/mappings?mal_id=48561',
      'https://os.test/subtitles/movie/tt14331144.json',
      'https://ani.test/mappings?mal_id=999',
    ])
  })
})

describe('ProviderRegistry with SubtitleProvider', () => {
  test('merges video sources and OpenSubtitles tracks in parallel, deduplicates subtitles, and isolates failing subtitle providers', async () => {
    const videoProvider: VideoSourceProvider = {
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
              src: 'https://cdn.example.com/video.m3u8',
              headers: null,
              priority: 10,
              audioLanguage: 'ja',
              hardsubLanguage: null,
            },
          ],
          subtitles: [
            {
              provider: 'sun',
              language: 'en',
              src: 'https://subs.example.com/shared-en.srt',
            },
          ],
        }
      },
    }

    const failingSubtitleProvider: SubtitleProvider = {
      id: 'broken-subs',
      async resolveSubtitles() {
        throw new Error('subtitle upstream failed')
      },
    }

    const { fetchImpl } = createMockFetch({
      'https://ani.test/mappings?mal_id=52991': () =>
        new Response(
          JSON.stringify({
            mappings: { imdb_id: 'tt22248376', type: 'TV' },
            episodes: { '1': { seasonNumber: 1, episodeNumber: 1 } },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        ),
      'https://os.test/subtitles/series/tt22248376:1:1.json': () =>
        new Response(
          JSON.stringify({
            subtitles: [
              // Native video provider already supplies 'en' -> external 'en' is suppressed
              {
                lang: 'eng',
                url: 'https://subs.example.com/os-unsynced-en.srt',
                SubEncoding: 'UTF-8',
              },
              {
                lang: 'spa',
                url: 'https://subs.example.com/es.srt',
                SubEncoding: 'UTF-8',
              },
              {
                lang: 'pob',
                url: 'https://subs.example.com/pt-br.srt',
                SubEncoding: 'UTF-8',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const openSubtitles = new OpenSubtitlesProvider({
      fetchImpl,
      aniZipBaseUrl: 'https://ani.test',
      openSubtitlesBaseUrl: 'https://os.test',
    })

    const registry = new ProviderRegistry([videoProvider], null, [
      failingSubtitleProvider,
      openSubtitles,
    ])

    expect(registry.subtitleProviderIds).toEqual([
      'broken-subs',
      'opensubtitles',
    ])

    const result = await registry.resolveAll({
      anilistId: 154587,
      malId: 52991,
      episodeNumber: 1,
      title: 'Frieren',
    })

    expect(result.sources).toHaveLength(1)
    expect(result.providers).toEqual(['miruro'])
    expect(result.subtitles).toEqual([
      {
        provider: 'sun',
        language: 'en',
        src: 'https://subs.example.com/shared-en.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'es',
        src: 'https://subs.example.com/es.srt',
      },
      {
        provider: 'opensubtitles',
        language: 'pt-BR',
        src: 'https://subs.example.com/pt-br.srt',
      },
    ])
  })

  test('GET /health includes subtitleProviders when configured', async () => {
    const handler = createProviderServerHandler({
      providerIds: ['miruro', 'jkanime'],
      subtitleProviderIds: ['opensubtitles'],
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
      providers: ['miruro', 'jkanime'],
      subtitleProviders: ['opensubtitles'],
    })
  })
})
