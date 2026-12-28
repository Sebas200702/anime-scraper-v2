import { describe, expect, it } from 'bun:test'
import {
  NINEANIME_PRIORITY,
  NineAnimeProvider,
  decryptMegaPlayEnc,
} from '../src/libs/video-providers/nineanime-provider.js'

const encryptMegaPlayPayload = async (payload: unknown): Promise<string> => {
  const pad = (value: string, len: number): Uint8Array<ArrayBuffer> => {
    const encoded = new TextEncoder().encode(value)
    const out = new Uint8Array(new ArrayBuffer(len))
    out.set(encoded.subarray(0, Math.min(len, encoded.length)))
    return out
  }
  const key = await crypto.subtle.importKey(
    'raw',
    pad('i?LMTAx0Q6,:}50U', 32),
    { name: 'AES-CBC' },
    false,
    ['encrypt']
  )
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: pad("W0;27ToaUpl_P%'c", 16) },
    key,
    new TextEncoder().encode(JSON.stringify(payload))
  )
  return Buffer.from(cipher)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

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

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?q=')) {
        return jsonResponse(SEARCH_JSON)
      }
      if (url === 'https://9anime.mov/api/episodes/18542') {
        return jsonResponse(EPISODES_JSON)
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const embedFetchImpl: typeof fetch = (async (
      input: string | URL | Request,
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
    }) as unknown as typeof fetch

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
    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?q=')) {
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
    }) as unknown as typeof fetch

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

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?q=')) {
        searchCalls++
        return jsonResponse(SEARCH_JSON)
      }
      if (url === 'https://9anime.mov/api/episodes/18542') {
        return jsonResponse(EPISODES_JSON)
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const embedFetchImpl: typeof fetch = (async (
      input: string | URL | Request
    ) => {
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
    }) as unknown as typeof fetch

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

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?q=')) {
        queries.push(decodeURIComponent(url.split('q=')[1] ?? ''))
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
    }) as unknown as typeof fetch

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
    }) as unknown as typeof fetch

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
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input)
        if (url.includes('/api/search')) return jsonResponse(SEARCH_JSON)
        if (url.includes('/api/episodes/')) return jsonResponse(EPISODES_JSON)
        return htmlResponse('<div>no data-id here</div>')
      }) as unknown as typeof fetch,
    })

    expect(
      await missingDataIdProvider.resolveEpisode({
        title: "Frieren: Beyond Journey's End",
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })
  })

  it('resolves live 9anime.mov watch pages with encrypted MegaPlay enc payload', async () => {
    const encSub = await encryptMegaPlayPayload({
      file: 'https://cdn.nexabloom.top/frieren/sub/master.m3u8',
    })
    const encDub = await encryptMegaPlayPayload({
      file: 'https://cdn.nexabloom.top/frieren/dub/master.m3u8',
    })

    const decrypted = await decryptMegaPlayEnc(encSub)
    expect(decrypted?.file).toBe(
      'https://cdn.nexabloom.top/frieren/sub/master.m3u8'
    )

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://9anime.mov/api/search?q=')) {
        return jsonResponse({
          results: [
            {
              id: 137,
              title: 'Frieren: Beyond Journey\u2019s End',
              slug: 'frieren-beyond-journeys-end',
              url: '/5yqw7aw-6767',
            },
          ],
        })
      }
      if (url === 'https://9anime.mov/5yqw7aw-6767-ep-1') {
        return htmlResponse(`
          <div class="as-server-btn" data-type="sub" data-url="https://gogoanime.me.uk/newplayer.php?id=frieren-18542?ep=107257&amp;type=hd-1&amp;category=sub">HD-1</div>
          <div class="as-server-btn" data-type="dub" data-url="https://megaplay.buzz/stream/mal/52991/1/dub">DUB-1</div>
        `)
      }
      if (url === 'https://megaplay.buzz/stream/s-2/107257/sub') {
        return htmlResponse('<div data-id="13461"></div>')
      }
      if (url === 'https://megaplay.buzz/stream/mal/52991/1/dub') {
        return htmlResponse('<div data-id="13454"></div>')
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=13461') {
        return jsonResponse({ enc: encSub, tracks: [] })
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=13454') {
        return jsonResponse({ enc: encDub, tracks: [] })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new NineAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 1,
    })

    expect(result.sources.map((s) => [s.audio, s.src])).toEqual([
      ['sub', 'https://cdn.nexabloom.top/frieren/sub/master.m3u8'],
      ['dub', 'https://cdn.nexabloom.top/frieren/dub/master.m3u8'],
    ])
  })

  it('uses direct MegaPlay /stream/mal shortcut when malId is provided', async () => {
    const urls: string[] = []
    const encSub = await encryptMegaPlayPayload({
      file: 'https://cdn.nexabloom.top/mal/master.m3u8',
    })

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      urls.push(url)
      if (url === 'https://megaplay.buzz/stream/mal/52991/1/sub') {
        return htmlResponse('<div data-id="13461"></div>')
      }
      if (url === 'https://megaplay.buzz/stream/getSources?id=13461') {
        return jsonResponse({ enc: encSub, tracks: [] })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new NineAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      malId: 52991,
      title: 'Sousou no Frieren',
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(
      'https://cdn.nexabloom.top/mal/master.m3u8'
    )
    expect(urls.some((u) => u.includes('/api/search'))).toBe(false)
  })
})

describe('NineAnimeProvider skipTimes', () => {
  const resolve = async (
    payloads: Record<'sub' | 'dub', Record<string, unknown>>
  ) => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input)
      const embed = /\/stream\/mal\/52991\/1\/(sub|dub)$/.exec(url)
      if (embed) return htmlResponse(`<div data-id="mp-${embed[1]}"></div>`)
      const id = /getSources\?id=mp-(sub|dub)$/.exec(url)?.[1]
      if (id === 'sub' || id === 'dub') {
        return jsonResponse({
          sources: { file: `https://cdn.megaplay.buzz/${id}/master.m3u8` },
          ...payloads[id],
        })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch
    const provider = new NineAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 1,
    })
    return result.sources
  }

  it('sends the intro and outro of each file on that source only', async () => {
    const sources = await resolve({
      sub: {
        intro: { start: 58, end: 148 },
        outro: { start: 1290, end: 1379 },
      },
      dub: { intro: { start: 57, end: 88 }, outro: { start: 0, end: 0 } },
    })

    expect(sources.map((s) => [s.audio, s.skipTimes])).toEqual([
      [
        'sub',
        [
          { kind: 'Opening', startSeconds: 58, endSeconds: 148 },
          { kind: 'Ending', startSeconds: 1290, endSeconds: 1379 },
        ],
      ],
      ['dub', [{ kind: 'Opening', startSeconds: 57, endSeconds: 88 }]],
    ])
  })

  it('keeps the source and omits the field for absent or malformed values', async () => {
    const sources = await resolve({
      sub: { intro: 'bad', outro: null },
      dub: { intro: { start: 0, end: 0 } },
    })

    expect(sources).toHaveLength(2)
    for (const source of sources) expect('skipTimes' in source).toBe(false)
  })
})
