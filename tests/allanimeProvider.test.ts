import { describe, expect, test } from 'bun:test'
import {
  ALLANIME_PRIORITY,
  AllAnimeProvider,
  decodeAllAnimeSourceUrl,
} from '../src/libs/video-providers/allanime-provider.js'

const API_ORIGIN = 'https://api.allanime.day'
const CLOCK_ORIGIN = 'https://allanime.day'

/** Encodes a plain string into AllAnime's `--` XOR-0x38 hex format. */
const encodeAllAnimeSourceUrl = (plain: string): string => {
  const bytes = new TextEncoder().encode(plain)
  const hex = Array.from(bytes, (byte) =>
    (byte ^ 0x38).toString(16).padStart(2, '0')
  ).join('')
  return `--${hex}`
}

interface RecordedRequest {
  readonly url: string
  readonly headers: Record<string, string>
}

interface MockRouteResult {
  readonly status?: number
  readonly body: unknown
}

const createMockFetch = (
  handler: (url: URL, req: RecordedRequest) => MockRouteResult | null
) => {
  const requests: RecordedRequest[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const headers: Record<string, string> = {}
    if (init?.headers && !(init.headers instanceof Headers)) {
      if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) {
          if (k !== undefined && v !== undefined) headers[k] = v
        }
      } else {
        for (const [k, v] of Object.entries(init.headers)) {
          if (typeof v === 'string') headers[k] = v
        }
      }
    }
    const recorded: RecordedRequest = { url: rawUrl, headers }
    requests.push(recorded)

    const result = handler(new URL(rawUrl), recorded)
    if (result === null) {
      return new Response('not found', { status: 404 })
    }
    const status = result.status ?? 200
    const text =
      typeof result.body === 'string'
        ? result.body
        : JSON.stringify(result.body)
    return new Response(text, {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch
  return { fetchImpl, requests }
}

const parseVariables = (url: URL): Record<string, unknown> => {
  const raw = url.searchParams.get('variables')
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
}

describe('decodeAllAnimeSourceUrl', () => {
  test('decodes XOR-56 hex and converts /clock to /clock.json', () => {
    const encoded = encodeAllAnimeSourceUrl('/apivtwo/clock?id=abc123')
    expect(decodeAllAnimeSourceUrl(encoded)).toBe(
      '/apivtwo/clock.json?id=abc123'
    )
  })

  test('does not double-convert when already /clock.json', () => {
    const encoded = encodeAllAnimeSourceUrl('/apivtwo/clock.json?id=xyz')
    expect(decodeAllAnimeSourceUrl(encoded)).toBe('/apivtwo/clock.json?id=xyz')
  })

  test('decodes direct https URLs encoded with XOR-56', () => {
    const direct = 'https://cdn.example.com/streams/ep1.m3u8'
    const encoded = encodeAllAnimeSourceUrl(direct)
    expect(decodeAllAnimeSourceUrl(encoded)).toBe(direct)
  })

  test('passes through plain non-encoded URLs unchanged', () => {
    const plain = 'https://cdn.example.com/video.mp4'
    expect(decodeAllAnimeSourceUrl(plain)).toBe(plain)
  })

  test('returns empty string for malformed hex payloads', () => {
    expect(decodeAllAnimeSourceUrl('--')).toBe('')
    expect(decodeAllAnimeSourceUrl('--abc')).toBe('')
    expect(decodeAllAnimeSourceUrl('--zzzz')).toBe('')
  })
})

describe('AllAnimeProvider', () => {
  test('matches by aniListId first and resolves both sub and dub with headers', async () => {
    const subClockPath = '/apivtwo/clock?id=sub-frieren-1'
    const dubClockPath = '/apivtwo/clock?id=dub-frieren-1'

    const { fetchImpl, requests } = createMockFetch((url) => {
      if (url.origin === API_ORIGIN && url.pathname === '/api') {
        const query = url.searchParams.get('query') ?? ''
        const vars = parseVariables(url)
        if (query.includes('shows(')) {
          return {
            body: {
              data: {
                shows: {
                  edges: [
                    {
                      _id: 'wrong-show',
                      name: 'Sousou no Frieren',
                      englishName: 'Frieren: Beyond Journey’s End',
                      malId: 99999,
                      aniListId: 99999,
                    },
                    {
                      _id: 'frieren-id',
                      name: 'Different Name',
                      englishName: 'Other Title',
                      malId: '52991',
                      aniListId: '154587',
                    },
                  ],
                },
              },
            },
          }
        }
        if (query.includes('episode(') && vars.showId === 'frieren-id') {
          if (vars.translationType === 'sub') {
            return {
              body: {
                data: {
                  episode: {
                    sourceUrls: [
                      {
                        sourceName: 'Default',
                        sourceUrl: encodeAllAnimeSourceUrl(subClockPath),
                      },
                    ],
                  },
                },
              },
            }
          }
          if (vars.translationType === 'dub') {
            return {
              body: {
                data: {
                  episode: {
                    sourceUrls: [
                      {
                        sourceName: 'S-mp4',
                        sourceUrl: encodeAllAnimeSourceUrl(dubClockPath),
                      },
                    ],
                  },
                },
              },
            }
          }
        }
      }

      if (
        url.origin === CLOCK_ORIGIN &&
        url.pathname === '/apivtwo/clock.json'
      ) {
        const id = url.searchParams.get('id')
        if (id === 'sub-frieren-1') {
          return {
            body: {
              links: [
                {
                  link: 'https://cdn.example.com/sub-1080.m3u8',
                  hls: true,
                  resolutionStr: '1080p',
                  headers: {
                    referer: 'https://allmanga.to/',
                    Origin: 'https://allmanga.to',
                    'User-Agent': 'CustomUA/1.0',
                    Cookie: 'secret=1',
                    Authorization: 'Bearer nope',
                  },
                },
              ],
            },
          }
        }
        if (id === 'dub-frieren-1') {
          return {
            body: {
              links: [
                {
                  link: 'https://cdn.example.com/dub-720.mp4',
                  mp4: true,
                  resolutionStr: '720',
                },
              ],
            },
          }
        }
      }

      return null
    })

    const provider = new AllAnimeProvider({ fetchImpl })
    expect(provider.id).toBe('allanime')

    const result = await provider.resolveEpisode({
      anilistId: 154587,
      malId: 52991,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
    })

    expect(result.subtitles).toEqual([])
    expect(result.sources).toEqual([
      {
        provider: 'allanime',
        serverName: 'AllAnime Default (SUB)',
        audio: 'sub',
        format: 'hls',
        quality: '1080p',
        src: 'https://cdn.example.com/sub-1080.m3u8',
        headers: {
          Referer: 'https://allmanga.to/',
          Origin: 'https://allmanga.to',
          'User-Agent': 'CustomUA/1.0',
        },
        priority: ALLANIME_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: null,
      },
      {
        provider: 'allanime',
        serverName: 'AllAnime S-mp4 (DUB)',
        audio: 'dub',
        format: 'mp4',
        quality: '720p',
        src: 'https://cdn.example.com/dub-720.mp4',
        headers: null,
        priority: ALLANIME_PRIORITY,
        audioLanguage: 'en',
        hardsubLanguage: null,
      },
    ])

    // Every outbound request includes the required Referer and User-Agent
    expect(requests.length).toBe(5)
    for (const req of requests) {
      expect(req.headers.Referer).toBe('https://allmanga.to')
      expect(req.headers['User-Agent']).toContain('Mozilla/5.0')
    }
  })

  test('falls back to malId match when aniListId does not match', async () => {
    const { fetchImpl } = createMockFetch((url) => {
      if (url.pathname === '/api') {
        const query = url.searchParams.get('query') ?? ''
        const vars = parseVariables(url)
        if (query.includes('shows(')) {
          return {
            body: {
              data: {
                shows: {
                  edges: [
                    {
                      _id: 'mal-matched-id',
                      name: 'Unrelated Name',
                      malId: 52991,
                      aniListId: null,
                    },
                  ],
                },
              },
            },
          }
        }
        if (query.includes('episode(') && vars.showId === 'mal-matched-id') {
          return {
            body: {
              data: {
                episode: {
                  sourceUrls: [
                    {
                      sourceName: 'DirectHLS',
                      sourceUrl: encodeAllAnimeSourceUrl(
                        'https://stream.example.com/master.m3u8'
                      ),
                    },
                  ],
                },
              },
            },
          }
        }
      }
      return null
    })

    const provider = new AllAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 999999,
      malId: 52991,
      episodeNumber: 3,
      title: 'Sousou no Frieren',
      preferredAudio: ['sub'],
    })

    expect(result.sources).toEqual([
      {
        provider: 'allanime',
        serverName: 'AllAnime DirectHLS (SUB)',
        audio: 'sub',
        format: 'hls',
        quality: null,
        src: 'https://stream.example.com/master.m3u8',
        headers: null,
        priority: ALLANIME_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: null,
      },
    ])
  })

  test('falls back to pickSeries title match over name and englishName', async () => {
    const { fetchImpl } = createMockFetch((url) => {
      if (url.pathname === '/api') {
        const query = url.searchParams.get('query') ?? ''
        const vars = parseVariables(url)
        if (query.includes('shows(')) {
          return {
            body: {
              data: {
                shows: {
                  edges: [
                    {
                      _id: 'season-2-id',
                      name: 'Jujutsu Kaisen 2nd Season',
                      englishName: 'Jujutsu Kaisen Season 2',
                    },
                    {
                      _id: 'season-1-id',
                      name: 'Jujutsu Kaisen (TV)',
                      englishName: 'Jujutsu Kaisen',
                    },
                  ],
                },
              },
            },
          }
        }
        if (query.includes('episode(') && vars.showId === 'season-1-id') {
          return {
            body: {
              data: {
                episode: {
                  sourceUrls: [
                    {
                      sourceName: 'DirectMP4',
                      sourceUrl: 'https://cdn.example.com/jjk-1.mp4',
                    },
                  ],
                },
              },
            },
          }
        }
      }
      return null
    })

    const provider = new AllAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      episodeNumber: 1,
      title: 'Jujutsu Kaisen',
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://cdn.example.com/jjk-1.mp4')
    expect(result.sources[0]?.format).toBe('mp4')
  })

  test('respects preferredAudio filtering and skips requests when empty', async () => {
    const { fetchImpl, requests } = createMockFetch((url) => {
      if (url.pathname === '/api') {
        const query = url.searchParams.get('query') ?? ''
        const vars = parseVariables(url)
        if (query.includes('shows(')) {
          return {
            body: {
              data: {
                shows: {
                  edges: [{ _id: 'show-1', name: 'Bleach', aniListId: 269 }],
                },
              },
            },
          }
        }
        if (query.includes('episode(')) {
          return {
            body: {
              data: {
                episode: {
                  sourceUrls: [
                    {
                      sourceName: 'Luf-mp4',
                      sourceUrl: `https://cdn.example.com/${String(vars.translationType)}.m3u8`,
                    },
                  ],
                },
              },
            },
          }
        }
      }
      return null
    })

    const provider = new AllAnimeProvider({ fetchImpl })

    const emptyRes = await provider.resolveEpisode({
      anilistId: 269,
      episodeNumber: 1,
      title: 'Bleach',
      preferredAudio: [],
    })
    expect(emptyRes).toEqual({ sources: [], subtitles: [] })
    expect(requests).toHaveLength(0)

    const dubOnly = await provider.resolveEpisode({
      anilistId: 269,
      episodeNumber: 1,
      title: 'Bleach',
      preferredAudio: ['dub'],
    })
    expect(dubOnly.sources).toHaveLength(1)
    expect(dubOnly.sources[0]?.audio).toBe('dub')
    expect(dubOnly.sources[0]?.audioLanguage).toBe('en')
    expect(dubOnly.sources[0]?.src).toBe('https://cdn.example.com/dub.m3u8')
    const episodeReqs = requests.filter((r) =>
      (new URL(r.url).searchParams.get('query') ?? '').includes('episode(')
    )
    expect(episodeReqs).toHaveLength(1)
  })

  test('prefers HLS over MP4 and orders by highest resolution first', async () => {
    const clockPath = '/apivtwo/clock?id=multi'
    const { fetchImpl } = createMockFetch((url) => {
      if (url.pathname === '/api') {
        const query = url.searchParams.get('query') ?? ''
        if (query.includes('shows(')) {
          return {
            body: {
              data: {
                shows: {
                  edges: [{ _id: 'multi-show', aniListId: 100 }],
                },
              },
            },
          }
        }
        if (query.includes('episode(')) {
          return {
            body: {
              data: {
                episode: {
                  sourceUrls: [
                    {
                      sourceName: 'Yt-mp4',
                      sourceUrl: encodeAllAnimeSourceUrl(clockPath),
                    },
                    {
                      sourceName: 'Embed',
                      sourceUrl: encodeAllAnimeSourceUrl(
                        'https://mp4upload.com/embed-xyz.html'
                      ),
                    },
                  ],
                },
              },
            },
          }
        }
      }
      if (url.pathname === '/apivtwo/clock.json') {
        return {
          body: {
            links: [
              {
                link: 'https://cdn.example.com/1080.mp4',
                mp4: true,
                resolutionStr: '1080p',
              },
              {
                link: 'https://cdn.example.com/720.m3u8',
                hls: true,
                resolutionStr: '720p',
              },
              {
                link: 'https://cdn.example.com/1080.m3u8',
                hls: true,
                resolutionStr: '1080p',
              },
              {
                link: 'https://cdn.example.com/480.mp4',
                mp4: true,
                resolutionStr: '480p',
              },
            ],
          },
        }
      }
      return null
    })

    const provider = new AllAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 100,
      episodeNumber: 1,
      title: 'Test Show',
      preferredAudio: ['sub'],
    })

    expect(result.sources.map((s) => `${s.format}:${s.quality}`)).toEqual([
      'hls:1080p',
      'hls:720p',
      'mp4:1080p',
      'mp4:480p',
    ])
  })

  test('caches showId across episodes and skips redundant search calls', async () => {
    const { fetchImpl, requests } = createMockFetch((url) => {
      if (url.pathname === '/api') {
        const query = url.searchParams.get('query') ?? ''
        const vars = parseVariables(url)
        if (query.includes('shows(')) {
          return {
            body: {
              data: {
                shows: {
                  edges: [{ _id: 'cached-show', aniListId: 42 }],
                },
              },
            },
          }
        }
        if (query.includes('episode(')) {
          return {
            body: {
              data: {
                episode: {
                  sourceUrls: [
                    {
                      sourceName: 'Default',
                      sourceUrl: `https://cdn.example.com/ep-${String(vars.episodeString)}.m3u8`,
                    },
                  ],
                },
              },
            },
          }
        }
      }
      return null
    })

    const provider = new AllAnimeProvider({ fetchImpl })
    const ep1 = await provider.resolveEpisode({
      anilistId: 42,
      episodeNumber: 1,
      title: 'Cached Anime',
      preferredAudio: ['sub'],
    })
    const ep2 = await provider.resolveEpisode({
      anilistId: 42,
      episodeNumber: 2,
      title: 'Cached Anime',
      preferredAudio: ['sub'],
    })

    expect(ep1.sources[0]?.src).toBe('https://cdn.example.com/ep-1.m3u8')
    expect(ep2.sources[0]?.src).toBe('https://cdn.example.com/ep-2.m3u8')

    const searchRequests = requests.filter((r) =>
      (new URL(r.url).searchParams.get('query') ?? '').includes('shows(')
    )
    expect(searchRequests).toHaveLength(1)
  })

  test('strips non-whitelisted headers and returns null when none are allowed', async () => {
    const clockPath = '/apivtwo/clock?id=hdrs'
    const { fetchImpl } = createMockFetch((url) => {
      if (url.pathname === '/api') {
        const query = url.searchParams.get('query') ?? ''
        if (query.includes('shows(')) {
          return {
            body: {
              data: {
                shows: {
                  edges: [{ _id: 'hdr-show', aniListId: 7 }],
                },
              },
            },
          }
        }
        if (query.includes('episode(')) {
          return {
            body: {
              data: {
                episode: {
                  sourceUrls: [
                    {
                      sourceName: 'Default',
                      sourceUrl: encodeAllAnimeSourceUrl(clockPath),
                    },
                  ],
                },
              },
            },
          }
        }
      }
      if (url.pathname === '/apivtwo/clock.json') {
        return {
          body: {
            links: [
              {
                link: 'https://cdn.example.com/stream.m3u8',
                hls: true,
                resolutionStr: 'hls',
                headers: {
                  Cookie: 'a=b',
                  'X-Forwarded-For': '1.2.3.4',
                },
              },
            ],
          },
        }
      }
      return null
    })

    const provider = new AllAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 7,
      episodeNumber: 1,
      title: 'Header Test',
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.headers).toBeNull()
    expect(result.sources[0]?.quality).toBeNull()
  })

  test('degrades to empty result on 404, malformed JSON, and network errors', async () => {
    const { fetchImpl: notFoundFetch } = createMockFetch(() => null)
    const p1 = new AllAnimeProvider({ fetchImpl: notFoundFetch })
    expect(
      await p1.resolveEpisode({
        anilistId: 1,
        episodeNumber: 1,
        title: 'Missing',
      })
    ).toEqual({ sources: [], subtitles: [] })

    const { fetchImpl: badJsonFetch } = createMockFetch(() => ({
      status: 200,
      body: 'not valid json {{{',
    }))
    const p2 = new AllAnimeProvider({ fetchImpl: badJsonFetch })
    expect(
      await p2.resolveEpisode({
        anilistId: 1,
        episodeNumber: 1,
        title: 'Bad JSON',
      })
    ).toEqual({ sources: [], subtitles: [] })

    const throwingFetch = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    const p3 = new AllAnimeProvider({ fetchImpl: throwingFetch })
    expect(
      await p3.resolveEpisode({
        anilistId: 1,
        episodeNumber: 1,
        title: 'Boom',
      })
    ).toEqual({ sources: [], subtitles: [] })
  })
})
