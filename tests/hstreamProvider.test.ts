import { describe, expect, test } from 'bun:test'
import { HStreamProvider } from '../src/libs/video-providers/hstream-provider.js'

const makeFetch = (routes: Record<string, () => Response>) => {
  const calls: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString()
    calls.push(url)
    return routes[url]?.() ?? new Response('Not Found', { status: 404 })
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('HStreamProvider (adult-gated direct MP4 + VTT)', () => {
  test('makes zero requests and returns empty when isAdult is false or omitted', async () => {
    const { fetchImpl, calls } = makeFetch({})
    const provider = new HStreamProvider({
      origin: 'https://hs.test',
      fetchImpl,
    })

    expect(
      await provider.resolveEpisode({
        malId: 1,
        episodeNumber: 1,
        title: 'Test Show',
      })
    ).toEqual({ sources: [], subtitles: [] })
    expect(
      await provider.resolveEpisode({
        malId: 1,
        episodeNumber: 1,
        title: 'Test Show',
        isAdult: false,
      })
    ).toEqual({ sources: [], subtitles: [] })
    expect(calls).toHaveLength(0)
  })

  test('resolves direct MP4 and synced VTT subtitles when isAdult is true', async () => {
    const { fetchImpl } = makeFetch({
      'https://hs.test/search?search=Sare%20Tsuma': () =>
        new Response(
          '<a href="https://hs.test/hentai/sare-tsuma-2">Sare Tsuma - 2</a>',
          { status: 200 }
        ),
      'https://hs.test/hentai/sare-tsuma-2': () => {
        const headers = new Headers({
          'set-cookie': 'XSRF-TOKEN=abc%3D123; Path=/',
        })
        return new Response('<input id="e_id" value="2069">', {
          status: 200,
          headers,
        })
      },
      'https://hs.test/player/api': () =>
        new Response(
          JSON.stringify({
            stream_url: '2026/Sare.Tsuma/E02',
            stream_domains: ['https://cdn.hs.test'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const provider = new HStreamProvider({
      origin: 'https://hs.test',
      fetchImpl,
    })
    const res = await provider.resolveEpisode({
      malId: 99,
      episodeNumber: 2,
      title: 'Sare Tsuma',
      isAdult: true,
    })

    expect(res).toEqual({
      sources: [
        {
          provider: 'hstream',
          serverName: 'HStream (SUB)',
          audio: 'sub',
          format: 'mp4',
          quality: '720p',
          src: 'https://cdn.hs.test/2026/Sare.Tsuma/E02/x264.720p.mp4',
          headers: { Referer: 'https://hs.test/' },
          priority: 40,
          audioLanguage: 'ja',
          hardsubLanguage: null,
        },
      ],
      subtitles: [
        {
          provider: 'hstream',
          language: 'en',
          label: 'English',
          src: 'https://cdn.hs.test/2026/Sare.Tsuma/E02/eng.vtt',
        },
      ],
    })
  })
})
