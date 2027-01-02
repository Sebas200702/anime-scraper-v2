import { describe, expect, test } from 'bun:test'
import { AniLibriaProvider } from '../src/libs/video-providers/anilibria-provider.js'

const makeFetch = (routes: Record<string, () => Response>) => {
  const calls: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString()
    calls.push(url)
    return routes[url]?.() ?? new Response('Not Found', { status: 404 })
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('AniLibriaProvider (ru dub)', () => {
  test('matches strictly by title/year and emits highest Russian dub HLS stream', async () => {
    const { fetchImpl, calls } = makeFetch({
      'https://al.test/api/v1/app/search/releases?query=Sousou%20no%20Frieren':
        () =>
          new Response(
            JSON.stringify([
              {
                alias: 'sousou-no-frieren',
                year: 2023,
                name: { english: 'Sousou no Frieren', main: 'Фрирен' },
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } }
          ),
      'https://al.test/api/v1/anime/releases/sousou-no-frieren': () =>
        new Response(
          JSON.stringify({
            episodes: [
              {
                ordinal: 1,
                hls_1080: 'https://cache.libria.fun/1/1080.m3u8',
                hls_720: 'https://cache.libria.fun/1/720.m3u8',
                hls_480: 'https://cache.libria.fun/1/480.m3u8',
              },
              {
                ordinal: 2,
                hls_720: 'https://cache.libria.fun/2/720.m3u8',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const provider = new AniLibriaProvider({
      origin: 'https://al.test',
      fetchImpl,
    })

    const ep1 = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
      year: 2023,
    })
    expect(ep1).toEqual({
      sources: [
        {
          provider: 'anilibria',
          serverName: 'AniLibria (RU)',
          audio: 'dub',
          format: 'hls',
          quality: '1080p',
          src: 'https://cache.libria.fun/1/1080.m3u8',
          headers: { Referer: 'https://al.test/' },
          priority: 35,
          audioLanguage: 'ru',
          hardsubLanguage: null,
        },
      ],
      subtitles: [],
    })

    // Second episode hits both alias and release caches.
    const ep2 = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 2,
      title: 'Sousou no Frieren',
      year: 2023,
    })
    expect(ep2.sources[0]?.quality).toBe('720p')
    expect(calls).toHaveLength(2)
  })

  test('skips fetching when preferredAudio excludes dub', async () => {
    const { fetchImpl, calls } = makeFetch({})
    const provider = new AniLibriaProvider({
      origin: 'https://al.test',
      fetchImpl,
    })
    const res = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
      preferredAudio: ['sub'],
    })
    expect(res).toEqual({ sources: [], subtitles: [] })
    expect(calls).toHaveLength(0)
  })
})
