import { describe, expect, test } from 'bun:test'
import { CONFIG } from '../src/config/config.js'
import { MIRURO_PROVIDER_PRIORITY } from '../src/libs/miruro/miruro-promote.js'
import { ANIMEAV1_PRIORITY } from '../src/libs/video-providers/animeav1-provider.js'
import { JKANIME_PRIORITY } from '../src/libs/video-providers/jkanime-provider.js'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import {
  DEFAULT_TOKO_TIMEOUT_MS,
  TATAKAI_PRIORITY,
  TatakaiProvider,
} from '../src/libs/video-providers/tatakai-provider.js'
import type {
  VideoProviderResult,
  VideoSourceProvider,
} from '../src/libs/video-providers/types.js'

interface RecordedRequest {
  readonly url: string
  readonly headers: Headers
  readonly signal?: AbortSignal
}

const createMockFetch = (
  routes: Record<
    string,
    string | ((request: RecordedRequest) => Response | Promise<Response>)
  >
): { fetchImpl: typeof fetch; requests: RecordedRequest[] } => {
  const requests: RecordedRequest[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    const headers = new Headers(init?.headers)
    const recorded: RecordedRequest = {
      url,
      headers,
      signal: init?.signal ?? undefined,
    }
    requests.push(recorded)

    const handler = routes[url]
    if (handler === undefined) {
      return new Response('Not found', { status: 404 })
    }
    if (typeof handler === 'function') {
      return handler(recorded)
    }
    return new Response(handler, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch

  return { fetchImpl, requests }
}

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

/** Toko SourceResult row shape (verified against Snozxyx/Toko api/src/server.js). */
const tokoSource = (
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  source: 'animepahe',
  providerName: 'AnimePahe',
  providerKey: 'animepahe',
  server: 'AnimePahe',
  url: 'https://eu-cdn.example.com/master.m3u8',
  sourceType: 'hls',
  type: 'hls',
  quality: 'unknown',
  headers: {},
  audioLanguage: 'ja',
  language: 'Japanese',
  isDub: false,
  subtitles: [],
  refererCandidates: [],
  providerPriority: 0,
  ...overrides,
})

describe('TatakaiProvider', () => {
  test('maps a full Toko envelope: filters non-hls/mp4, selects one row per audio, whitelists headers, dedupes subtitles', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    const { fetchImpl, requests } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            // Best sub candidate: hls, ja, providerPriority 0, full headers.
            tokoSource({
              url: 'https://eu-cdn.example.com/master.m3u8',
              sourceType: 'hls',
              type: 'hls',
              quality: '1080p',
              headers: {
                Referer: 'https://animepahe.ru/',
                Origin: 'https://animepahe.ru',
                'User-Agent': 'UA/1.0',
                Cookie: 'session=secret',
                'X-Custom': 'drop-me',
              },
              audioLanguage: 'ja',
              subtitles: [
                {
                  url: 'https://cdn.example.com/en.vtt',
                  label: 'English',
                  language: 'en',
                  default: true,
                },
                {
                  url: 'https://cdn.example.com/es.vtt',
                  label: 'Spanish',
                  language: 'es',
                },
                // Exact duplicate (same language + src) must be deduped.
                {
                  url: 'https://cdn.example.com/en.vtt',
                  label: 'English',
                  language: 'en',
                },
              ],
              refererCandidates: [
                'https://animepahe.ru/',
                'https://animepahe.ru/watch',
              ],
              providerPriority: 0,
            }),
            // Same audio (sub), worse providerPriority → must lose.
            tokoSource({
              source: 'zoro',
              server: 'Zoro',
              url: 'https://zoro-cdn.example.com/master.m3u8',
              sourceType: 'hls',
              type: 'hls',
              quality: '720p',
              audioLanguage: 'ja',
              providerPriority: 3,
            }),
            // Best dub candidate: mp4, es (dub), providerPriority 5.
            tokoSource({
              source: 'animeya',
              server: 'AnimeYa',
              url: 'https://ya-cdn.example.com/dub-es.mp4',
              sourceType: 'mp4',
              type: 'mp4',
              quality: '1080p',
              headers: { 'User-Agent': 'UA/2.0' },
              audioLanguage: 'es',
              isDub: true,
              providerPriority: 5,
            }),
            // Same dub audio but English → loses to es regardless of priority.
            tokoSource({
              source: 'another',
              server: 'Another',
              url: 'https://an-cdn.example.com/dub-en.mp4',
              sourceType: 'mp4',
              type: 'mp4',
              quality: '1080p',
              audioLanguage: 'en',
              isDub: true,
              providerPriority: 0,
            }),
            // Torrent → filtered out.
            tokoSource({
              source: 'nyaa',
              server: 'Nyaa',
              url: 'magnet:?xt=urn:btih:abc',
              sourceType: 'torrent',
              type: 'torrent',
              providerPriority: 8,
            }),
            // Embed → filtered out.
            tokoSource({
              source: 'megaplay',
              server: 'MegaPlay',
              url: 'https://megaplay.example/embed/xyz',
              sourceType: 'custom',
              type: 'embed',
              providerPriority: 2,
            }),
          ],
          byLanguage: {},
          byType: {},
          providerStatus: [],
          count: 6,
          cached: false,
          fetchedAt: '2026-12-09T00:00:00.000Z',
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })

    expect(requests.map((r) => r.url)).toEqual([sourcesUrl])
    expect(result).toEqual({
      sources: [
        {
          provider: 'tatakai',
          serverName: 'AnimePahe (JA)',
          audio: 'sub',
          format: 'hls',
          quality: '1080p',
          src: 'https://eu-cdn.example.com/master.m3u8',
          headers: {
            Referer: 'https://animepahe.ru/',
            Origin: 'https://animepahe.ru',
            'User-Agent': 'UA/1.0',
          },
          refererCandidates: [
            'https://animepahe.ru/',
            'https://animepahe.ru/watch',
          ],
          priority: TATAKAI_PRIORITY,
          audioLanguage: 'ja',
          hardsubLanguage: null,
        },
        {
          provider: 'tatakai',
          serverName: 'AnimeYa (ES)',
          audio: 'dub',
          format: 'mp4',
          quality: '1080p',
          src: 'https://ya-cdn.example.com/dub-es.mp4',
          headers: { 'User-Agent': 'UA/2.0' },
          priority: TATAKAI_PRIORITY,
          audioLanguage: 'es',
          hardsubLanguage: null,
        },
      ],
      subtitles: [
        {
          provider: 'tatakai',
          language: 'en',
          label: 'English',
          src: 'https://cdn.example.com/en.vtt',
        },
        {
          provider: 'tatakai',
          language: 'es',
          label: 'Spanish',
          src: 'https://cdn.example.com/es.vtt',
        },
      ],
    })
  })

  test('prefers es over en inside the dub audio group and breaks ties by providerPriority then quality', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=21&episode=2&maxConcurrency=16'

    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            // en dub, best providerPriority → still loses to es on language.
            tokoSource({
              source: 'en-provider',
              server: 'EnProvider',
              url: 'https://en.example.com/dub.m3u8',
              sourceType: 'hls',
              type: 'hls',
              quality: '1080p',
              audioLanguage: 'en',
              isDub: true,
              providerPriority: 0,
            }),
            // es dub, worse priority but preferred language → wins the dub row.
            tokoSource({
              source: 'es-provider',
              server: 'EsProvider',
              url: 'https://es.example.com/dub.mp4',
              sourceType: 'mp4',
              type: 'mp4',
              quality: '720p',
              audioLanguage: 'es',
              isDub: true,
              providerPriority: 9,
            }),
          ],
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 21,
      episodeNumber: 2,
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://es.example.com/dub.mp4')
    expect(result.sources[0]?.serverName).toBe('EsProvider (ES)')
    expect(result.sources[0]?.audio).toBe('dub')
  })

  test('breaks equal-language ties by providerPriority ASC then quality resolution', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=5&episode=1&maxConcurrency=16'

    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            // Same language, same providerPriority, lower resolution → loses.
            tokoSource({
              source: 'weak',
              server: 'Weak',
              url: 'https://weak.example.com/low.mp4',
              sourceType: 'mp4',
              type: 'mp4',
              quality: '720p',
              audioLanguage: 'ja',
              providerPriority: 1,
            }),
            tokoSource({
              source: 'strong',
              server: 'Strong',
              url: 'https://strong.example.com/high.mp4',
              sourceType: 'mp4',
              type: 'mp4',
              quality: '1080p',
              audioLanguage: 'ja',
              providerPriority: 1,
            }),
          ],
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 5,
      episodeNumber: 1,
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://strong.example.com/high.mp4')
  })

  test('returns EMPTY_RESULT without fetching when anilistId is missing (Toko keys by AniList id)', async () => {
    const { fetchImpl, requests } = createMockFetch({})
    const provider = new TatakaiProvider({ fetchImpl })

    for (const anilistId of [undefined, null, 0, -3]) {
      const result = await provider.resolveEpisode({
        anilistId,
        malId: 52991,
        episodeNumber: 1,
      })
      expect(result).toEqual({ sources: [], subtitles: [] })
    }
    expect(requests).toHaveLength(0)
  })

  test('returns EMPTY_RESULT on network error, timeout abort, non-200 and malformed JSON without throwing', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    const networkErrorFetch = (async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof fetch
    const timeoutFetch = (async () => {
      throw new Error('The operation was aborted')
    }) as unknown as typeof fetch
    const { fetchImpl: serverErrorFetch } = createMockFetch({
      [sourcesUrl]: () => new Response('boom', { status: 502 }),
    })
    const { fetchImpl: malformedFetch } = createMockFetch({
      [sourcesUrl]: () =>
        new Response('not-json{', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    })

    const cases: Array<typeof fetch> = [
      networkErrorFetch,
      timeoutFetch,
      serverErrorFetch,
      malformedFetch,
    ]
    for (const fetchImpl of cases) {
      const provider = new TatakaiProvider({ fetchImpl })
      const result = await provider.resolveEpisode({
        anilistId: 154587,
        episodeNumber: 1,
      })
      expect(result).toEqual({ sources: [], subtitles: [] })
    }
  })

  test('returns EMPTY_RESULT when Toko reports no usable sources', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=7&maxConcurrency=16'

    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [],
          byLanguage: {},
          byType: {},
          providerStatus: [],
          count: 0,
          cached: false,
          fetchedAt: '2026-12-09T00:00:00.000Z',
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 7,
    })
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('drops subtitle tracks without a usable url or language from selected sources', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              subtitles: [
                { label: 'No url', language: 'en' },
                { url: 'https://cdn.example.com/ok.vtt', language: 'en' },
                { url: 'https://cdn.example.com/nolang.vtt' },
              ],
            }),
          ],
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })

    expect(result.subtitles).toEqual([
      {
        provider: 'tatakai',
        language: 'en',
        src: 'https://cdn.example.com/ok.vtt',
      },
    ])
  })

  test('registers in ProviderRegistry and sorts after a priority-30 sibling', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              url: 'https://eu-cdn.example.com/master.m3u8',
              sourceType: 'hls',
              type: 'hls',
              quality: '1080p',
              audioLanguage: 'ja',
              providerPriority: 0,
            }),
          ],
        }),
    })

    const jkanimeLike: VideoSourceProvider = {
      id: 'jkanime',
      async resolveEpisode(): Promise<VideoProviderResult> {
        return {
          sources: [
            {
              provider: 'jkanime',
              serverName: 'Desu (ES)',
              audio: 'sub',
              format: 'hls',
              quality: null,
              src: 'https://playmudos.example.com/hls/master.m3u8',
              headers: null,
              priority: 30,
              audioLanguage: 'ja',
              hardsubLanguage: 'es',
            },
          ],
          subtitles: [],
        }
      },
    }

    const registry = new ProviderRegistry([
      jkanimeLike,
      new TatakaiProvider({ fetchImpl }),
    ])
    const result = await registry.resolveAll({
      anilistId: 154587,
      episodeNumber: 1,
    })

    expect(result.providers).toEqual(['jkanime', 'tatakai'])
    // Distinct providers coexist under the (episode_id, provider, audio) key;
    // tatakai must sort after the priority-30 jkanime row.
    expect(result.sources).toHaveLength(2)
    const tatakaiRow = result.sources.find((s) => s.provider === 'tatakai')
    const jkanimeRow = result.sources.find((s) => s.provider === 'jkanime')
    expect(tatakaiRow?.priority).toBe(TATAKAI_PRIORITY)
    expect(
      (tatakaiRow?.priority ?? 0) > (jkanimeRow?.priority ?? Infinity)
    ).toBe(true)
  })

  test('default timeout tolerates Toko cold fan-out (3 minutes, env-configurable)', () => {
    // Cold provider fan-out measured ~142s against the live sidecar, so the
    // default must far exceed the old 8s fetch timeout.
    expect(DEFAULT_TOKO_TIMEOUT_MS).toBe(180_000)
    if (process.env.TOKO_TIMEOUT_MS === undefined) {
      expect(CONFIG.TOKO_TIMEOUT_MS).toBe(180_000)
    }
  })

  test('wires the timeout into the fetch signal: short override aborts, default stays pending', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    // Hanging fetch that rejects when its signal aborts (mimics real fetch).
    const abortingFetch = (async (
      _input: string | URL | Request,
      init?: RequestInit
    ): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new Error('AbortError'))
        )
      })) as typeof fetch

    const shortProvider = new TatakaiProvider({
      fetchImpl: abortingFetch,
      timeoutMs: 50,
    })
    const shortResult = await shortProvider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })
    expect(shortResult).toEqual({ sources: [], subtitles: [] })

    // Gated fetch that records the signal and waits for a manual release.
    let defaultSignal: AbortSignal | undefined
    let release: (() => void) | undefined
    const gatedFetch = (async (
      _input: string | URL | Request,
      init?: RequestInit
    ): Promise<Response> =>
      new Promise((resolve) => {
        defaultSignal = init?.signal ?? undefined
        release = () =>
          resolve(
            new Response(JSON.stringify({ sources: [] }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          )
      })) as typeof fetch

    const defaultProvider = new TatakaiProvider({ fetchImpl: gatedFetch })
    const pending = defaultProvider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })
    // A 3-minute default must not fire while a 50ms timeout clearly does.
    await Bun.sleep(200)
    expect(defaultSignal?.aborted).toBe(false)
    release?.()
    await pending
  })

  test('normalizes Toko placeholder quality "unknown" to null on promoted rows', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    // Toko stamps quality: 'unknown' (normalizeQuality fallback) when the
    // upstream quality is undetectable; the contract wants null there.
    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              url: 'https://eu-cdn.example.com/master.m3u8',
              sourceType: 'hls',
              type: 'hls',
              quality: 'unknown',
              audioLanguage: 'ja',
            }),
          ],
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.quality).toBeNull()
  })

  test('returns EMPTY_RESULT (no throw) when the Toko sidecar is unreachable', async () => {
    // Real fetch against a closed port (discard service, nothing listens);
    // connection is refused immediately, well under the 1.5s ceiling.
    const provider = new TatakaiProvider({
      origin: 'http://127.0.0.1:9',
      fetchImpl: fetch,
      timeoutMs: 1500,
    })

    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })

    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('rejects non-http(s) URLs for sources and subtitles without shadowing valid https sources', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            // Higher-priority invalid schemes and malformed URLs must be rejected before selection.
            tokoSource({
              source: 'xss',
              server: 'Xss',
              url: 'javascript:alert(1)',
              providerPriority: 0,
            }),
            tokoSource({
              source: 'local',
              server: 'Local',
              url: 'file:///etc/passwd',
              providerPriority: 0,
            }),
            tokoSource({
              source: 'relative',
              server: 'Relative',
              url: '/relative/path.m3u8',
              providerPriority: 0,
            }),
            tokoSource({
              source: 'malformed',
              server: 'Malformed',
              url: 'not a valid url',
              providerPriority: 0,
            }),
            // Lower-priority valid https source must be promoted instead.
            tokoSource({
              source: 'valid',
              server: 'Valid',
              url: 'https://cdn.example.com/valid.m3u8',
              providerPriority: 5,
              subtitles: [
                { url: 'javascript:alert(1)', language: 'en' },
                { url: 'file:///tmp/sub.vtt', language: 'fr' },
                { url: 'not-a-url', language: 'de' },
                { url: 'https://cdn.example.com/valid.vtt', language: 'es' },
              ],
            }),
          ],
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://cdn.example.com/valid.m3u8')
    expect(result.subtitles).toEqual([
      {
        provider: 'tatakai',
        language: 'es',
        src: 'https://cdn.example.com/valid.vtt',
      },
    ])
  })

  test('canonicalizes case-insensitive allowed headers and rejects CR/LF/NUL or whitespace-only values', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              headers: {
                referer: '  https://animepahe.ru/  ',
                origin: 'https://animepahe.ru',
                'user-agent': 'UA/3.0',
              },
            }),
            tokoSource({
              audioLanguage: 'es',
              isDub: true,
              headers: {
                referer: 'https://evil.example/\r\nX-Injected: 1',
                origin: 'https://evil.example/\n',
                'user-agent': 'bad\0ua',
              },
            }),
          ],
        }),
    })

    const provider = new TatakaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })

    expect(result.sources).toHaveLength(2)
    expect(result.sources[0]?.headers).toEqual({
      Referer: 'https://animepahe.ru/',
      Origin: 'https://animepahe.ru',
      'User-Agent': 'UA/3.0',
    })
    expect(result.sources[1]?.headers).toBeNull()

    const { fetchImpl: wsFetch } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              headers: {
                referer: '   \t  ',
                origin: '',
              },
            }),
          ],
        }),
    })
    const wsResult = await new TatakaiProvider({
      fetchImpl: wsFetch,
    }).resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })
    expect(wsResult.sources).toHaveLength(1)
    expect(wsResult.sources[0]?.headers).toBeNull()
  })

  test('falls back to DEFAULT_TOKO_TIMEOUT_MS when timeoutMs is NaN, <= 0, or Infinity', async () => {
    const sourcesUrl =
      'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'

    for (const timeoutMs of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
      const { fetchImpl, requests } = createMockFetch({
        [sourcesUrl]: () =>
          jsonResponse({
            sources: [
              tokoSource({
                url: 'https://cdn.example.com/ok.m3u8',
              }),
            ],
          }),
      })

      const provider = new TatakaiProvider({ fetchImpl, timeoutMs })
      const result = await provider.resolveEpisode({
        anilistId: 154587,
        episodeNumber: 1,
      })

      expect(result.sources).toHaveLength(1)
      expect(requests[0]?.signal?.aborted).toBe(false)
    }
  })

  test('returns EMPTY_RESULT without fetching when episodeNumber is invalid', async () => {
    const { fetchImpl, requests } = createMockFetch({})
    const provider = new TatakaiProvider({ fetchImpl })

    for (const episodeNumber of [0, -1, 1.5]) {
      const result = await provider.resolveEpisode({
        anilistId: 154587,
        episodeNumber,
      })
      expect(result).toEqual({ sources: [], subtitles: [] })
    }
    expect(requests).toHaveLength(0)
  })
})

describe('TatakaiProvider priority and broken hosts', () => {
  const sourcesUrl =
    'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=7&episode=1&maxConcurrency=16'

  test('sorts after miruro (sun/hop/bee), jkanime and the Spanish direct sources', () => {
    const miruroRanked = Object.entries(MIRURO_PROVIDER_PRIORITY)
      .filter(([name]) => name !== 'knob')
      .map(([, priority]) => priority)
    for (const priority of [
      ...miruroRanked,
      JKANIME_PRIORITY,
      ANIMEAV1_PRIORITY,
    ]) {
      expect(TATAKAI_PRIORITY).toBeGreaterThan(priority)
    }
  })

  test('drops nebula-animegg rows so the next best source wins', async () => {
    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              source: 'nebula-animegg',
              providerKey: 'nebula-animegg',
              server: 'Nebula',
              url: 'https://nebula.example.com/broken.mp4',
              sourceType: 'mp4',
              type: 'mp4',
              providerPriority: 0,
            }),
            tokoSource({
              url: 'https://eu-cdn.example.com/ok.m3u8',
              providerPriority: 4,
            }),
          ],
        }),
    })
    const result = await new TatakaiProvider({ fetchImpl }).resolveEpisode({
      anilistId: 7,
      episodeNumber: 1,
    })
    expect(result.sources.map((source) => source.src)).toEqual([
      'https://eu-cdn.example.com/ok.m3u8',
    ])
  })

  test('drops suffixed nebula-animegg-sub/-dub rows but keeps nebula-megaplay-*', async () => {
    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              source: 'nebula-animegg-sub',
              providerKey: 'nebula-animegg-sub',
              server: 'nebula-animegg-sub',
              url: 'https://www.animegg.org/play/a/video.mp4',
              sourceType: 'mp4',
              type: 'mp4',
            }),
            tokoSource({
              source: 'nebula-animegg-dub',
              providerKey: 'nebula-animegg-dub',
              server: 'nebula-animegg-dub',
              url: 'https://www.animegg.org/play/b/video.mp4',
              sourceType: 'mp4',
              type: 'mp4',
              isDub: true,
            }),
            tokoSource({
              source: 'nebula-megaplay-sub',
              providerKey: 'nebula-megaplay-sub',
              server: 'nebula-megaplay-sub',
              url: 'https://eu-cdn.example.com/megaplay.m3u8',
            }),
          ],
        }),
    })
    const result = await new TatakaiProvider({ fetchImpl }).resolveEpisode({
      anilistId: 7,
      episodeNumber: 1,
    })
    expect(result.sources.map((source) => source.src)).toEqual([
      'https://eu-cdn.example.com/megaplay.m3u8',
    ])
  })

  test('returns no source when nebula-animegg is the only candidate', async () => {
    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({
              source: 'Nebula-AnimeGG',
              url: 'https://nebula.example.com/broken.mp4',
              sourceType: 'mp4',
              type: 'mp4',
            }),
          ],
        }),
    })
    const result = await new TatakaiProvider({ fetchImpl }).resolveEpisode({
      anilistId: 7,
      episodeNumber: 1,
    })
    expect(result.sources).toEqual([])
  })

  test('canonicalizes the real audio language it computes', async () => {
    const { fetchImpl } = createMockFetch({
      [sourcesUrl]: () =>
        jsonResponse({
          sources: [
            tokoSource({ audioLanguage: 'ja' }),
            tokoSource({
              audioLanguage: 'pt',
              url: 'https://pt-cdn.example.com/dub.m3u8',
            }),
          ],
        }),
    })
    const result = await new TatakaiProvider({ fetchImpl }).resolveEpisode({
      anilistId: 7,
      episodeNumber: 1,
    })
    const byAudio = new Map(result.sources.map((s) => [s.audio, s]))
    expect(byAudio.get('sub')?.audioLanguage).toBe('ja')
    expect(byAudio.get('dub')?.audioLanguage).toBe('pt')
  })
})

describe('TatakaiProvider SSE streaming', () => {
  const sourcesUrl =
    'http://127.0.0.1:8099/api/v3/toko/sources?anilistId=154587&episode=1&maxConcurrency=16'
  const encoder = new TextEncoder()

  const sseResponse = (stream: ReadableStream<Uint8Array>): Response =>
    new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    })

  test('streams event: source frames, collects within settleAfterFirstMs, and aborts the fetch signal', async () => {
    const timers: ReturnType<typeof setTimeout>[] = []
    const { fetchImpl, requests } = createMockFetch({
      [sourcesUrl]: () =>
        sseResponse(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const first = tokoSource({
                source: 'fast-sub',
                server: 'FastSub',
                url: 'https://fast.example.com/720.m3u8',
                quality: '720p',
                audioLanguage: 'ja',
                providerPriority: 4,
              })
              controller.enqueue(
                encoder.encode(
                  `event: source\ndata: ${JSON.stringify(first)}\n\n`
                )
              )
              // Second better source arrives within the 30ms settle window.
              timers.push(
                setTimeout(() => {
                  const second = tokoSource({
                    source: 'better-sub',
                    server: 'BetterSub',
                    url: 'https://better.example.com/1080.m3u8',
                    quality: '1080p',
                    audioLanguage: 'ja',
                    providerPriority: 0,
                  })
                  try {
                    controller.enqueue(
                      encoder.encode(
                        `event: source\ndata: ${JSON.stringify({ source: second })}\n\n`
                      )
                    )
                  } catch {
                    // Stream already cancelled.
                  }
                }, 10)
              )
              // Slow source after settle window should never be waited for.
              timers.push(
                setTimeout(() => {
                  try {
                    controller.close()
                  } catch {
                    // Stream already cancelled.
                  }
                }, 5_000)
              )
            },
            cancel() {
              for (const timer of timers) clearTimeout(timer)
            },
          })
        ),
    })

    const startedAt = Date.now()
    const provider = new TatakaiProvider({
      fetchImpl,
      settleAfterFirstMs: 30,
      maxWaitMs: 2_000,
    })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })
    const elapsedMs = Date.now() - startedAt

    for (const timer of timers) clearTimeout(timer)
    expect(requests[0]?.headers.get('accept')).toBe(
      'text/event-stream, application/json'
    )
    expect(requests[0]?.signal?.aborted).toBe(true)
    expect(elapsedMs).toBeLessThan(1_000)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://better.example.com/1080.m3u8')
    expect(result.sources[0]?.serverName).toBe('BetterSub (JA)')
  })

  test('stops immediately on event: done without waiting for settleAfterFirstMs', async () => {
    const { fetchImpl, requests } = createMockFetch({
      [sourcesUrl]: () =>
        sseResponse(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const row = tokoSource({
                source: 'instant',
                server: 'Instant',
                url: 'https://instant.example.com/master.m3u8',
                audioLanguage: 'ja',
              })
              controller.enqueue(
                encoder.encode(
                  `event: sources\r\ndata: ${JSON.stringify({ sources: [row] })}\r\n\r\nevent: done\r\ndata: {}\r\n\r\n`
                )
              )
              // Intentionally keep the stream open after `event: done`.
            },
          })
        ),
    })

    const startedAt = Date.now()
    const provider = new TatakaiProvider({
      fetchImpl,
      settleAfterFirstMs: 5_000,
      maxWaitMs: 5_000,
    })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })
    const elapsedMs = Date.now() - startedAt

    expect(elapsedMs).toBeLessThan(500)
    expect(requests[0]?.signal?.aborted).toBe(false)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(
      'https://instant.example.com/master.m3u8'
    )
  })

  test('returns partial playable sources when maxWaitMs expires before event: done', async () => {
    const { fetchImpl, requests } = createMockFetch({
      [sourcesUrl]: () =>
        sseResponse(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const row = tokoSource({
                source: 'partial',
                server: 'Partial',
                url: 'https://partial.example.com/master.m3u8',
                audioLanguage: 'ja',
              })
              controller.enqueue(
                encoder.encode(
                  `event: source\ndata: ${JSON.stringify(row)}\n\n`
                )
              )
              // Never sends `event: done` and settleAfterFirstMs is longer than maxWaitMs.
            },
          })
        ),
    })

    const startedAt = Date.now()
    const provider = new TatakaiProvider({
      fetchImpl,
      settleAfterFirstMs: 5_000,
      maxWaitMs: 50,
    })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })
    const elapsedMs = Date.now() - startedAt

    expect(elapsedMs).toBeLessThan(1_000)
    expect(requests[0]?.signal?.aborted).toBe(true)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(
      'https://partial.example.com/master.m3u8'
    )
  })

  test('ignores broken, non-playable, heartbeat, and malformed SSE frames until a real playable source arrives', async () => {
    const timers: ReturnType<typeof setTimeout>[] = []
    const { fetchImpl, requests } = createMockFetch({
      [sourcesUrl]: () =>
        sseResponse(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const broken = tokoSource({
                source: 'nebula-animegg-sub',
                providerKey: 'nebula-animegg-sub',
                url: 'https://www.animegg.org/play/a/video.mp4',
                sourceType: 'mp4',
                type: 'mp4',
              })
              const embed = tokoSource({
                source: 'megaplay',
                url: 'https://megaplay.example/embed/xyz',
                sourceType: 'custom',
                type: 'embed',
              })
              controller.enqueue(
                encoder.encode(
                  [
                    ': heartbeat',
                    '',
                    'event: source',
                    'data: {not-valid-json',
                    '',
                    'event: source',
                    `data: ${JSON.stringify(broken)}`,
                    '',
                    'event: source',
                    `data: ${JSON.stringify(embed)}`,
                    '',
                    '',
                  ].join('\n')
                )
              )
              // Real playable source arrives AFTER settleAfterFirstMs (60ms > 25ms),
              // proving the settle timer was NOT started by the junk frames above.
              timers.push(
                setTimeout(() => {
                  const valid = tokoSource({
                    source: 'real',
                    server: 'Real',
                    url: 'https://real.example.com/master.m3u8',
                    audioLanguage: 'ja',
                  })
                  try {
                    controller.enqueue(
                      encoder.encode(
                        `event: source\ndata: ${JSON.stringify(valid)}\n\n`
                      )
                    )
                  } catch {
                    // Stream already cancelled.
                  }
                }, 60)
              )
            },
            cancel() {
              for (const timer of timers) clearTimeout(timer)
            },
          })
        ),
    })

    const provider = new TatakaiProvider({
      fetchImpl,
      settleAfterFirstMs: 25,
      maxWaitMs: 2_000,
    })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
    })

    for (const timer of timers) clearTimeout(timer)
    expect(requests[0]?.signal?.aborted).toBe(true)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://real.example.com/master.m3u8')
  })
})
