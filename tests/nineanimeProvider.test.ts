import { describe, expect, it } from 'bun:test'
import {
  NINEANIME_PRIORITY,
  NineAnimeProvider,
} from '../src/libs/video-providers/nineanime-provider.js'

const SEARCH_JSON = {
  results: [
    {
      id: '18542',
      slug: 'frieren-beyond-journeys-end-18542',
      title: "Frieren: Beyond Journey's End",
      releaseDate: '2023',
    },
    {
      id: '19999',
      slug: 'frieren-season-2-19999',
      title: "Frieren: Beyond Journey's End Season 2",
      releaseDate: '2026',
    },
  ],
}

const EPISODES_JSON = {
  episodes: [
    { number: 1, id: 'ep-101' },
    { number: 2, id: 'ep-102' },
  ],
}

const jsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const htmlResponse = (html: string, status = 200): Response =>
  new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html' },
  })

describe('NineAnimeProvider', () => {
  it('resolves sub and dub MegaPlay streams with subtitles', async () => {
    const embedCalls: Array<{
      url: string
      referer: string | null
      xRequestedWith: string | null
    }> = []

    const fetchImpl: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?keyword=')) {
        return jsonResponse(SEARCH_JSON)
      }
      if (url === 'https://9anime.mov/api/episodes/18542') {
        return jsonResponse(EPISODES_JSON)
      }
      return new Response('Not found', { status: 404 })
    }) as typeof fetch

    const embedFetchImpl: typeof fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit
    ) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      embedCalls.push({
        url,
        referer: headers.get('referer'),
        xRequestedWith: headers.get('x-requested-with'),
      })

      if (url === 'https://megaplay.buzz/stream/s-2/ep-101/sub') {
        return htmlResponse(
          '<div id="megaplay-player" data-id="mp-sub-1"></div>'
        )
      }
      if (url === 'https://megaplay.buzz/stream/s-2/ep-101/dub') {
        return htmlResponse(
          '<div id="megaplay-player" data-id="mp-dub-1"></div>'
        )
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=mp-sub-1') {
        return jsonResponse({
          sources: { file: 'https://cdn.megaplay.buzz/sub/master.m3u8' },
          tracks: [
            {
              file: 'https://cdn.megaplay.buzz/subs/en.vtt',
              label: 'English',
              kind: 'captions',
            },
            {
              file: 'https://cdn.megaplay.buzz/subs/es.vtt',
              label: 'Spanish',
              kind: 'subtitles',
            },
            {
              file: 'https://cdn.megaplay.buzz/thumbs.vtt',
              label: 'Thumbnails',
              kind: 'thumbnails',
            },
          ],
        })
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=mp-dub-1') {
        return jsonResponse({
          sources: [
            { file: 'https://cdn.megaplay.buzz/dub/720.mp4', label: '720p' },
            {
              file: 'https://cdn.megaplay.buzz/dub/1080.mp4',
              label: '1080p',
              type: 'mp4',
            },
          ],
          tracks: [
            {
              file: 'https://cdn.megaplay.buzz/subs/en.vtt',
              label: 'English',
              kind: 'captions',
            },
          ],
        })
      }
      return new Response('Not found', { status: 404 })
    }) as typeof fetch

    const provider = new NineAnimeProvider({ fetchImpl, embedFetchImpl })
    expect(provider.id).toBe('nineanime')

    const result = await provider.resolveEpisode({
      anilistId: 154587,
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 1,
    })

    expect(result.sources).toEqual([
      {
        provider: 'nineanime',
        serverName: '9Anime MegaPlay (SUB)',
        audio: 'sub',
        format: 'hls',
        quality: null,
        src: 'https://cdn.megaplay.buzz/sub/master.m3u8',
        headers: { Referer: 'https://megaplay.buzz/' },
        priority: NINEANIME_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: null,
      },
      {
        provider: 'nineanime',
        serverName: '9Anime MegaPlay (DUB)',
        audio: 'dub',
        format: 'mp4',
        quality: '1080p',
        src: 'https://cdn.megaplay.buzz/dub/1080.mp4',
        headers: { Referer: 'https://megaplay.buzz/' },
        priority: NINEANIME_PRIORITY,
        audioLanguage: 'en',
        hardsubLanguage: null,
      },
    ])

    expect(result.subtitles).toEqual([
      {
        provider: 'nineanime',
        language: 'English',
        label: 'English',
        src: 'https://cdn.megaplay.buzz/subs/en.vtt',
      },
      {
        provider: 'nineanime',
        language: 'Spanish',
        label: 'Spanish',
        src: 'https://cdn.megaplay.buzz/subs/es.vtt',
      },
    ])

    expect(embedCalls).toEqual([
      {
        url: 'https://megaplay.buzz/stream/s-2/ep-101/sub',
        referer: 'https://9anime.mov/',
        xRequestedWith: null,
      },
      {
        url: 'https://megaplay.buzz/stream/getSources?id=mp-sub-1',
        referer: 'https://megaplay.buzz/',
        xRequestedWith: 'XMLHttpRequest',
      },
      {
        url: 'https://megaplay.buzz/stream/s-2/ep-101/dub',
        referer: 'https://9anime.mov/',
        xRequestedWith: null,
      },
      {
        url: 'https://megaplay.buzz/stream/getSources?id=mp-dub-1',
        referer: 'https://megaplay.buzz/',
        xRequestedWith: 'XMLHttpRequest',
      },
    ])
  })

  it('supports array search responses and HTML /ajax/episode/list fallback', async () => {
    const fetchImpl: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?keyword=')) {
        return jsonResponse([
          { id: 18542, title: "Frieren: Beyond Journey's End" },
        ])
      }
      if (url === 'https://9anime.mov/api/episodes/18542') {
        return new Response('Not found', { status: 404 })
      }
      if (url === 'https://9anime.mov/ajax/episode/list/18542') {
        return jsonResponse({
          html: '<a class="ep-item" data-number="2" data-id="ep-html-2" href="/watch/2">2</a>',
        })
      }
      if (url === 'https://megaplay.buzz/stream/s-2/ep-html-2/dub') {
        return htmlResponse('<div data-id="mp-dub-2"></div>')
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=mp-dub-2') {
        return jsonResponse({
          sources: [{ file: 'https://cdn.megaplay.buzz/dub/ep2.m3u8' }],
        })
      }
      return new Response('Not found', { status: 404 })
    }) as typeof fetch

    const provider = new NineAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 2,
      preferredAudio: ['dub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.audio).toBe('dub')
    expect(result.sources[0]?.audioLanguage).toBe('en')
    expect(result.sources[0]?.src).toBe(
      'https://cdn.megaplay.buzz/dub/ep2.m3u8'
    )
  })

  it('caches anime id across episode lookups and respects preferredAudio', async () => {
    let searchCalls = 0
    const embedUrls: string[] = []

    const fetchImpl: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?keyword=')) {
        searchCalls++
        return jsonResponse(SEARCH_JSON)
      }
      if (url === 'https://9anime.mov/api/episodes/18542') {
        return jsonResponse(EPISODES_JSON)
      }
      return new Response('Not found', { status: 404 })
    }) as typeof fetch

    const embedFetchImpl: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      embedUrls.push(url)
      if (url.startsWith('https://megaplay.buzz/stream/s-2/')) {
        return htmlResponse('<div data-id="mp-1"></div>')
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=mp-1') {
        return jsonResponse({
          sources: { file: 'https://cdn.megaplay.buzz/stream.m3u8' },
        })
      }
      return new Response('Not found', { status: 404 })
    }) as typeof fetch

    const provider = new NineAnimeProvider({ fetchImpl, embedFetchImpl })
    const ep1 = await provider.resolveEpisode({
      malId: 52991,
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })
    const ep2 = await provider.resolveEpisode({
      malId: 52991,
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 2,
      preferredAudio: ['sub'],
    })

    expect(ep1.sources).toHaveLength(1)
    expect(ep2.sources).toHaveLength(1)
    expect(searchCalls).toBe(1)
    expect(embedUrls.some((u) => u.endsWith('/dub'))).toBe(false)
  })

  it('falls back to Latin synonym when primary title has no search hits', async () => {
    const queries: string[] = []

    const fetchImpl: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?keyword=')) {
        queries.push(decodeURIComponent(url.split('keyword=')[1] ?? ''))
        if (url.includes('Beyond')) return jsonResponse(SEARCH_JSON)
        return jsonResponse({ results: [] })
      }
      if (url === 'https://9anime.mov/api/episodes/18542') {
        return jsonResponse(EPISODES_JSON)
      }
      if (url === 'https://megaplay.buzz/stream/s-2/ep-101/sub') {
        return htmlResponse('<div data-id="mp-syn"></div>')
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=mp-syn') {
        return jsonResponse({
          sources: { file: 'https://cdn.megaplay.buzz/syn.m3u8' },
        })
      }
      return new Response('Not found', { status: 404 })
    }) as typeof fetch

    const provider = new NineAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      title: 'Sousou no Frieren',
      synonyms: ['葬送のフリーレン', "Frieren: Beyond Journey's End"],
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(queries).toEqual([
      'Sousou no Frieren',
      "Frieren: Beyond Journey's End",
    ])
  })

  it('degrades to empty result on network errors, malformed responses, and missing inputs without throwing', async () => {
    const throwingFetch: typeof fetch = (async () => {
      throw new Error('ECONNRESET')
    }) as typeof fetch

    const provider = new NineAnimeProvider({ fetchImpl: throwingFetch })
    expect(
      await provider.resolveEpisode({
        title: "Frieren: Beyond Journey's End",
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await provider.resolveEpisode({
        title: "Frieren: Beyond Journey's End",
        episodeNumber: 1,
        preferredAudio: [],
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await provider.resolveEpisode({
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })

    const missingDataIdProvider = new NineAnimeProvider({
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/search')) return jsonResponse(SEARCH_JSON)
        if (url.includes('/api/episodes/')) return jsonResponse(EPISODES_JSON)
        return htmlResponse('<div>no data-id here</div>')
      }) as typeof fetch,
    })

    expect(
      await missingDataIdProvider.resolveEpisode({
        title: "Frieren: Beyond Journey's End",
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })
  })
})
