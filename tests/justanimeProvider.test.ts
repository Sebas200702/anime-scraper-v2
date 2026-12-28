import { describe, expect, test } from 'bun:test'
import {
  JUSTANIME_PRIORITY,
  JustAnimeProvider,
} from '../src/libs/video-providers/justanime-provider.js'

const API_ORIGIN = 'https://core.justanime.to/api'
const FRIEREN_ANILIST_ID = 154587
const FRIEREN_S2_ANILIST_ID = 182255

const SUB_M3U8 =
  'https://fetch1.nexabloom.top/anime/frieren/ep1-sub/master.m3u8?token=abc'
const DUB_M3U8 =
  'https://fetch1.nexabloom.top/anime/frieren/ep1-dub/master.m3u8?token=def'
const EP2_SUB_M3U8 =
  'https://fetch1.nexabloom.top/anime/frieren/ep2-sub/master.m3u8?token=ghi'

const ENG_VTT = 'https://mjmff.mysubsplay.com/anime/frieren/subtitles/eng-2.vtt'
const SPA_VTT = 'https://mjmff.mysubsplay.com/anime/frieren/subtitles/spa-4.vtt'
const THUMB_VTT =
  'https://mjmff.mysubsplay.com/anime/frieren/subtitles/thumbnails.vtt'

const SEARCH_FRIEREN_URL = `${API_ORIGIN}/search?query=${encodeURIComponent('Sousou no Frieren')}`
const SERVERS_EP1_URL = `${API_ORIGIN}/watch/${FRIEREN_ANILIST_ID}/episode/1/servers`
const SERVERS_EP2_URL = `${API_ORIGIN}/watch/${FRIEREN_ANILIST_ID}/episode/2/servers`
const WATCH_EP1_MOMO_URL = `${API_ORIGIN}/watch/${FRIEREN_ANILIST_ID}/episode/1/momo`
const WATCH_EP1_GIGI_URL = `${API_ORIGIN}/watch/${FRIEREN_ANILIST_ID}/episode/1/gigi`
const WATCH_EP2_MOMO_URL = `${API_ORIGIN}/watch/${FRIEREN_ANILIST_ID}/episode/2/momo`

const SEARCH_JSON = JSON.stringify({
  results: [
    {
      id: FRIEREN_ANILIST_ID,
      title: {
        english: "Frieren: Beyond Journey's End",
        romaji: 'Sousou no Frieren',
      },
      episodes: 28,
      type: 'TV',
      year: 2023,
    },
    {
      id: FRIEREN_S2_ANILIST_ID,
      title: {
        english: "Frieren: Beyond Journey's End Season 2",
        romaji: 'Sousou no Frieren 2nd Season',
      },
      episodes: 10,
      type: 'TV',
      year: 2026,
    },
  ],
})

const SERVERS_JSON = JSON.stringify({
  anilistId: FRIEREN_ANILIST_ID,
  episode: 1,
  servers: {
    momo: { sub: true, dub: true },
    gigi: { sub: true, dub: true },
    tara: { hindi: true },
  },
})

const MOMO_EP1_JSON = JSON.stringify({
  sub: {
    sources: [{ url: SUB_M3U8, quality: 'auto', isM3U8: true }],
    subtitles: [
      { file: ENG_VTT, label: 'English', kind: 'captions', default: true },
      { file: SPA_VTT, label: 'Spanish', kind: 'captions', default: false },
      { file: THUMB_VTT, label: 'Thumbnails', kind: 'thumbnails' },
    ],
    headers: {
      Referer: 'https://megaplay.buzz/',
      'X-Internal-Secret': 'should-be-stripped',
    },
  },
  dub: {
    sources: [{ url: DUB_M3U8, quality: 'auto', isM3U8: true }],
    subtitles: [
      { file: ENG_VTT, label: 'English', kind: 'captions', default: true },
    ],
    headers: {
      referer: 'https://megaplay.buzz/',
      origin: 'https://megaplay.buzz',
    },
  },
})

const GIGI_EP1_JSON = JSON.stringify({
  sub: {
    sources: [
      {
        url: 'https://www.animegg.org/play/1/video.mp4',
        quality: '360p',
        isM3U8: false,
      },
      {
        url: 'https://www.animegg.org/play/2/video.mp4',
        quality: '1080p',
        isM3U8: false,
      },
      {
        url: 'https://www.animegg.org/play/3/video.mp4',
        quality: '720p',
        isM3U8: false,
      },
    ],
    headers: { Referer: 'https://www.animegg.org/' },
  },
})

const createMockFetch = (
  routes: Record<string, { status?: number; body: string }>,
  calls: string[]
): typeof fetch => {
  return (async (input: string | URL | Request) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    calls.push(url)
    const hit = routes[url]
    if (!hit) return new Response('not found', { status: 404 })
    return new Response(hit.body, {
      status: hit.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
}

describe('JustAnimeProvider', () => {
  test('resolves sub and dub directly via anilistId in a single server fetch', async () => {
    const calls: string[] = []
    const fetchImpl = createMockFetch(
      {
        [SERVERS_EP1_URL]: { body: SERVERS_JSON },
        [WATCH_EP1_MOMO_URL]: { body: MOMO_EP1_JSON },
      },
      calls
    )

    const provider = new JustAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: FRIEREN_ANILIST_ID,
      malId: 52991,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
    })

    expect(result.sources).toHaveLength(2)
    expect(result.sources[0]).toEqual({
      provider: 'justanime',
      serverName: 'JustAnime Momo (SUB)',
      audio: 'sub',
      format: 'hls',
      quality: null,
      src: SUB_M3U8,
      headers: { Referer: 'https://megaplay.buzz/' },
      priority: JUSTANIME_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: null,
    })
    expect(result.sources[1]).toEqual({
      provider: 'justanime',
      serverName: 'JustAnime Momo (DUB)',
      audio: 'dub',
      format: 'hls',
      quality: null,
      src: DUB_M3U8,
      headers: {
        Referer: 'https://megaplay.buzz/',
        Origin: 'https://megaplay.buzz',
      },
      priority: JUSTANIME_PRIORITY,
      audioLanguage: 'en',
      hardsubLanguage: null,
    })

    // Thumbnails skipped and duplicate ENG_VTT from dub deduped
    expect(result.subtitles).toEqual([
      {
        provider: 'justanime',
        language: 'English',
        label: 'English',
        src: ENG_VTT,
      },
      {
        provider: 'justanime',
        language: 'Spanish',
        label: 'Spanish',
        src: SPA_VTT,
      },
    ])

    // No /search call, and /momo fetched only once for both sub & dub
    expect(calls).toEqual([SERVERS_EP1_URL, WATCH_EP1_MOMO_URL])
  })

  test('falls back to /search when anilistId is missing and caches the resolved id', async () => {
    const calls: string[] = []
    const fetchImpl = createMockFetch(
      {
        [SEARCH_FRIEREN_URL]: { body: SEARCH_JSON },
        [SERVERS_EP1_URL]: { body: SERVERS_JSON },
        [WATCH_EP1_MOMO_URL]: { body: MOMO_EP1_JSON },
        [SERVERS_EP2_URL]: {
          body: JSON.stringify({
            anilistId: FRIEREN_ANILIST_ID,
            episode: 2,
            servers: { momo: { sub: true, dub: false } },
          }),
        },
        [WATCH_EP2_MOMO_URL]: {
          body: JSON.stringify({
            sub: {
              sources: [{ url: EP2_SUB_M3U8, quality: '1080p', isM3U8: true }],
              subtitles: [],
            },
          }),
        },
      },
      calls
    )

    const provider = new JustAnimeProvider({ fetchImpl })
    const ep1 = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
      preferredAudio: ['sub'],
    })
    const ep2 = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 2,
      title: 'Sousou no Frieren',
      preferredAudio: ['sub'],
    })

    expect(ep1.sources).toHaveLength(1)
    expect(ep1.sources[0]?.src).toBe(SUB_M3U8)
    expect(ep2.sources).toHaveLength(1)
    expect(ep2.sources[0]?.src).toBe(EP2_SUB_M3U8)
    expect(ep2.sources[0]?.quality).toBe('1080p')
    expect(ep2.sources[0]?.headers).toBeNull()

    // /search called only once; cached for ep2
    expect(calls.filter((u) => u.includes('/search?'))).toHaveLength(1)
  })

  test('falls back to next server when primary fails and picks highest MP4 quality', async () => {
    const calls: string[] = []
    const fetchImpl = createMockFetch(
      {
        [SERVERS_EP1_URL]: { body: SERVERS_JSON },
        [WATCH_EP1_MOMO_URL]: { status: 500, body: '{"error":"boom"}' },
        [WATCH_EP1_GIGI_URL]: { body: GIGI_EP1_JSON },
      },
      calls
    )

    const provider = new JustAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: FRIEREN_ANILIST_ID,
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toEqual({
      provider: 'justanime',
      serverName: 'JustAnime Gigi (SUB)',
      audio: 'sub',
      format: 'mp4',
      quality: '1080p',
      src: 'https://www.animegg.org/play/2/video.mp4',
      headers: { Referer: 'https://www.animegg.org/' },
      priority: JUSTANIME_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: null,
    })
  })

  test('returns empty without hammering servers when /servers lists none', async () => {
    const calls: string[] = []
    const fetchImpl = createMockFetch(
      {
        [SERVERS_EP1_URL]: {
          body: JSON.stringify({
            anilistId: FRIEREN_ANILIST_ID,
            episode: 1,
            servers: { tara: { hindi: true } },
          }),
        },
      },
      calls
    )

    const provider = new JustAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: FRIEREN_ANILIST_ID,
      episodeNumber: 1,
    })

    expect(result).toEqual({ sources: [], subtitles: [] })
    expect(calls).toEqual([SERVERS_EP1_URL])
  })

  test('degrades cleanly on network errors and invalid lookups', async () => {
    const throwingFetch = (async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof fetch

    const provider = new JustAnimeProvider({ fetchImpl: throwingFetch })

    expect(
      await provider.resolveEpisode({
        anilistId: FRIEREN_ANILIST_ID,
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await provider.resolveEpisode({
        anilistId: FRIEREN_ANILIST_ID,
        episodeNumber: 0,
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await provider.resolveEpisode({
        anilistId: FRIEREN_ANILIST_ID,
        episodeNumber: 1,
        preferredAudio: [],
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await provider.resolveEpisode({
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })
  })
})

describe('JustAnimeProvider skipTimes', () => {
  const resolve = async (
    server: 'momo' | 'gigi',
    blocks: Record<'sub' | 'dub', Record<string, unknown>>
  ) => {
    const block = (audio: 'sub' | 'dub') => ({
      sources: [{ url: audio === 'sub' ? SUB_M3U8 : DUB_M3U8, isM3U8: true }],
      ...blocks[audio],
    })
    const fetchImpl = createMockFetch(
      {
        [SERVERS_EP1_URL]: {
          body: JSON.stringify({
            servers: { [server]: { sub: true, dub: true } },
          }),
        },
        [`${API_ORIGIN}/watch/${FRIEREN_ANILIST_ID}/episode/1/${server}`]: {
          body: JSON.stringify({ sub: block('sub'), dub: block('dub') }),
        },
      },
      []
    )
    const result = await new JustAnimeProvider({ fetchImpl }).resolveEpisode({
      anilistId: FRIEREN_ANILIST_ID,
      episodeNumber: 1,
    })
    return result.sources
  }
  const megaplay = { headers: { Referer: 'https://megaplay.buzz/' } }

  test('sends each audio its own momo MegaPlay values', async () => {
    const sources = await resolve('momo', {
      sub: {
        ...megaplay,
        intro: { start: 58, end: 148 },
        outro: { start: 1290, end: 1379 },
      },
      dub: { ...megaplay, intro: { start: 57, end: 88 } },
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

  test('omits values when the momo stream is not a MegaPlay file', async () => {
    const intro = { start: 58, end: 148 }
    const sources = await resolve('momo', {
      sub: { intro, headers: { Referer: 'https://other.example/' } },
      dub: { intro },
    })

    expect(sources).toHaveLength(2)
    for (const source of sources) expect('skipTimes' in source).toBe(false)
  })

  test('omits values from other servers', async () => {
    const intro = { start: 58, end: 148 }
    const sources = await resolve('gigi', {
      sub: { ...megaplay, intro },
      dub: { ...megaplay, intro },
    })

    expect(sources).toHaveLength(2)
    for (const source of sources) expect('skipTimes' in source).toBe(false)
  })
})
