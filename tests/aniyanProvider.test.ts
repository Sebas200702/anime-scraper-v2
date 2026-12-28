import { describe, expect, test } from 'bun:test'
import {
  ANIYAN_PRIORITY,
  AniyanProvider,
} from '../src/libs/video-providers/aniyan-provider.js'

const ORIGIN = 'https://aniyan.to'
const MEGAPLAY_ORIGIN = 'https://megaplay.buzz'
const FRIEREN_SLUG = 'frieren-beyond-journey-s-end-c6fbj'
const CHAPTER_EP1_ID = 97908
const CHAPTER_EP2_ID = 97909

const EMBED_SUB_1 = `${MEGAPLAY_ORIGIN}/stream/s-2/107257/sub`
const EMBED_SUB_2 = `${MEGAPLAY_ORIGIN}/stream/s-2/107257/sub?s=bcdn`
const EMBED_DUB_1 = `${MEGAPLAY_ORIGIN}/stream/s-2/107257/dub`
const EMBED_EP2_SUB = `${MEGAPLAY_ORIGIN}/stream/s-2/107259/sub`

const SUB_MEDIA_ID = '13461'
const SUB_ALT_MEDIA_ID = '13462'
const DUB_MEDIA_ID = '13454'
const EP2_MEDIA_ID = '13470'

const SUB_M3U8 =
  'https://fetch1.nexabloom.top/anime/frieren/ep1-sub/master.m3u8'
const SUB_ALT_M3U8 =
  'https://fetch2.nexabloom.top/anime/frieren/ep1-sub-bcdn/master.m3u8'
const DUB_M3U8 =
  'https://fetch1.nexabloom.top/anime/frieren/ep1-dub/master.m3u8'
const EP2_M3U8 =
  'https://fetch1.nexabloom.top/anime/frieren/ep2-sub/master.m3u8'

const ENG_VTT = 'https://mjmff.mysubsplay.com/anime/frieren/subtitles/eng-2.vtt'
const SPA_VTT = 'https://mjmff.mysubsplay.com/anime/frieren/subtitles/spa-4.vtt'
const THUMB_VTT =
  'https://yaf6t.emeralddrift.world/anime/frieren/preview/thumbnails.vtt'

const BROWSE_FRIEREN_URL = `${ORIGIN}/data/browse?keyword=${encodeURIComponent('Sousou no Frieren')}`
const ANIME_FRIEREN_URL = `${ORIGIN}/data/anime?slug=${encodeURIComponent(FRIEREN_SLUG)}`
const SERVERS_EP1_URL = `${ORIGIN}/data/servers?chapter=${CHAPTER_EP1_ID}`
const SERVERS_EP2_URL = `${ORIGIN}/data/servers?chapter=${CHAPTER_EP2_ID}`

const GET_SOURCES_SUB_1 = `${MEGAPLAY_ORIGIN}/stream/getSources?id=${SUB_MEDIA_ID}`
const GET_SOURCES_SUB_2 = `${MEGAPLAY_ORIGIN}/stream/getSources?id=${SUB_ALT_MEDIA_ID}&s=bcdn`
const GET_SOURCES_DUB_1 = `${MEGAPLAY_ORIGIN}/stream/getSources?id=${DUB_MEDIA_ID}`
const GET_SOURCES_EP2_SUB = `${MEGAPLAY_ORIGIN}/stream/getSources?id=${EP2_MEDIA_ID}`

const padKeyBytes = (
  value: string,
  length: number
): Uint8Array<ArrayBuffer> => {
  const encoded = new TextEncoder().encode(value)
  const out = new Uint8Array(new ArrayBuffer(length))
  out.set(encoded.subarray(0, Math.min(length, encoded.length)))
  return out
}

const encryptMegaPlayPayload = async (
  payload: Record<string, unknown>
): Promise<string> => {
  const key = await crypto.subtle.importKey(
    'raw',
    padKeyBytes('i?LMTAx0Q6,:}50U', 32),
    { name: 'AES-CBC' },
    false,
    ['encrypt']
  )
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-CBC', iv: padKeyBytes("W0;27ToaUpl_P%'c", 16) },
    key,
    new TextEncoder().encode(JSON.stringify(payload))
  )
  const bytes = new Uint8Array(encrypted)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const BROWSE_JSON = JSON.stringify({
  anime: [
    {
      id: 6180,
      slug: 'sousou-no-frieren-marumaru-no-mahou-mini-anime-5pfgv',
      title: 'Sousou no Frieren - Marumaru no Mahou (Mini Anime)',
      alternative: 'Sousou no Frieren Mini',
      year: 2023,
      mal_id: 56885,
      ani_id: 170068,
    },
    {
      id: 6351,
      slug: FRIEREN_SLUG,
      title: "Frieren: Beyond Journey's End",
      alternative: 'Sousou no Frieren',
      year: 2023,
      mal_id: 52991,
      ani_id: 154587,
    },
    {
      id: 8384,
      slug: 'frieren-beyond-journey-s-end-season-2-cp7ym',
      title: "Frieren: Beyond Journey's End Season 2",
      alternative: 'Sousou no Frieren 2nd Season',
      year: 2026,
      mal_id: 59978,
      ani_id: 182255,
    },
  ],
})

const ANIME_JSON = JSON.stringify({
  anime: [
    {
      id: 6351,
      slug: FRIEREN_SLUG,
      chapters: [
        { id: CHAPTER_EP1_ID, chapter_number: '1', is_sub: 1, is_dub: 1 },
        { id: CHAPTER_EP2_ID, chapter_number: '2', is_sub: 1, is_dub: 1 },
      ],
    },
  ],
})

const SERVERS_EP1_JSON = JSON.stringify({
  ok: true,
  chapter_id: CHAPTER_EP1_ID,
  servers: {
    sub: [
      { name: 'Vidstream-2', link: EMBED_SUB_1 },
      { name: 'HD-2', link: EMBED_SUB_2 },
    ],
    dub: [{ name: 'Vidstream-2', link: EMBED_DUB_1 }],
  },
})

const SERVERS_EP2_JSON = JSON.stringify({
  ok: true,
  chapter_id: CHAPTER_EP2_ID,
  servers: {
    sub: [{ name: 'Vidstream-2', link: EMBED_EP2_SUB }],
    dub: [],
  },
})

const buildEmbedHtml = (mediaId: string): string =>
  `<div class="fix-area" id="megaplay-player" data-id="${mediaId}"></div>`

interface RecordedRequest {
  readonly url: string
  readonly headers: Record<string, string>
}

const normalizeHeaders = (
  headers: RequestInit['headers']
): Record<string, string> => {
  if (!headers) return {}
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string') out[k] = v
    else if (Array.isArray(v)) out[k] = v.join(', ')
  }
  return out
}

const createMockFetch = (
  routes: Record<string, string | (() => Response | Promise<Response>)>
) => {
  const requests: RecordedRequest[] = []
  const urls: string[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    urls.push(url)
    requests.push({ url, headers: normalizeHeaders(init?.headers) })
    const handler = routes[url]
    if (handler === undefined) return new Response('not found', { status: 404 })
    if (typeof handler === 'function') return await handler()
    return new Response(handler, { status: 200 })
  }) as typeof fetch
  return { fetchImpl, urls, requests }
}

const buildFullRoutes = async (): Promise<Record<string, string>> => {
  const encSub = await encryptMegaPlayPayload({ file: SUB_M3U8 })
  const encDub = await encryptMegaPlayPayload({ file: DUB_M3U8 })
  return {
    [BROWSE_FRIEREN_URL]: BROWSE_JSON,
    [ANIME_FRIEREN_URL]: ANIME_JSON,
    [SERVERS_EP1_URL]: SERVERS_EP1_JSON,
    [SERVERS_EP2_URL]: SERVERS_EP2_JSON,
    [EMBED_SUB_1]: buildEmbedHtml(SUB_MEDIA_ID),
    [EMBED_SUB_2]: buildEmbedHtml(SUB_ALT_MEDIA_ID),
    [EMBED_DUB_1]: buildEmbedHtml(DUB_MEDIA_ID),
    [EMBED_EP2_SUB]: buildEmbedHtml(EP2_MEDIA_ID),
    [GET_SOURCES_SUB_1]: JSON.stringify({
      enc: encSub,
      tracks: [
        { file: ENG_VTT, label: 'English', kind: 'captions', default: true },
        {
          file: SPA_VTT,
          label: 'Spanish (- Spanish(Latin America))',
          kind: 'captions',
        },
        { file: THUMB_VTT, kind: 'thumbnails' },
      ],
    }),
    [GET_SOURCES_SUB_2]: JSON.stringify({
      sources: { file: SUB_ALT_M3U8, type: 'hls', label: '1080p' },
      tracks: [{ file: ENG_VTT, label: 'English', kind: 'captions' }],
    }),
    [GET_SOURCES_DUB_1]: JSON.stringify({
      enc: encDub,
      tracks: [{ file: ENG_VTT, label: 'English', kind: 'captions' }],
    }),
    [GET_SOURCES_EP2_SUB]: JSON.stringify({
      sources: [{ file: EP2_M3U8, type: 'hls' }],
      tracks: [],
    }),
  }
}

const baseLookup = {
  malId: 52991,
  anilistId: 154587,
  title: 'Sousou no Frieren',
  episodeNumber: 1,
}

describe('AniyanProvider', () => {
  test('resolves SUB and DUB encrypted MegaPlay streams and deduplicates VTT subtitles', async () => {
    const { fetchImpl, urls, requests } = createMockFetch(
      await buildFullRoutes()
    )
    const provider = new AniyanProvider({ fetchImpl })
    const result = await provider.resolveEpisode(baseLookup)

    expect(provider.id).toBe('aniyan')
    expect(result.sources).toEqual([
      {
        provider: 'aniyan',
        serverName: 'Aniyan Vidstream-2 (SUB)',
        audio: 'sub',
        format: 'hls',
        quality: null,
        src: SUB_M3U8,
        headers: { Referer: `${MEGAPLAY_ORIGIN}/` },
        priority: ANIYAN_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: null,
      },
      {
        provider: 'aniyan',
        serverName: 'Aniyan Vidstream-2 (DUB)',
        audio: 'dub',
        format: 'hls',
        quality: null,
        src: DUB_M3U8,
        headers: { Referer: `${MEGAPLAY_ORIGIN}/` },
        priority: ANIYAN_PRIORITY,
        audioLanguage: 'en',
        hardsubLanguage: null,
      },
    ])

    // Deduplicated across SUB and DUB, and thumbnails track excluded
    expect(result.subtitles).toEqual([
      {
        provider: 'aniyan',
        language: 'English',
        label: 'English',
        src: ENG_VTT,
      },
      {
        provider: 'aniyan',
        language: 'Spanish (- Spanish(Latin America))',
        label: 'Spanish (- Spanish(Latin America))',
        src: SPA_VTT,
      },
    ])

    // First SUB server succeeded so backup HD-2 was not fetched
    expect(urls).not.toContain(EMBED_SUB_2)

    // Embed request sends Aniyan referer; getSources sends MegaPlay referer + XHR
    const embedReq = requests.find((r) => r.url === EMBED_SUB_1)
    expect(embedReq?.headers.Referer).toBe(`${ORIGIN}/`)
    const srcReq = requests.find((r) => r.url === GET_SOURCES_SUB_1)
    expect(srcReq?.headers.Referer).toBe(`${MEGAPLAY_ORIGIN}/`)
    expect(srcReq?.headers['X-Requested-With']).toBe('XMLHttpRequest')
  })

  test('matches by AniList ID when malId is omitted, and by alternative title when both IDs are omitted', async () => {
    const routes = await buildFullRoutes()

    const { fetchImpl: aniFetch } = createMockFetch(routes)
    const aniProvider = new AniyanProvider({ fetchImpl: aniFetch })
    const aniRes = await aniProvider.resolveEpisode({
      anilistId: 154587,
      title: 'Sousou no Frieren',
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })
    expect(aniRes.sources).toHaveLength(1)
    expect(aniRes.sources[0]?.src).toBe(SUB_M3U8)

    const { fetchImpl: titleFetch } = createMockFetch(routes)
    const titleProvider = new AniyanProvider({ fetchImpl: titleFetch })
    const titleRes = await titleProvider.resolveEpisode({
      title: 'Sousou no Frieren',
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })
    expect(titleRes.sources).toHaveLength(1)
    expect(titleRes.sources[0]?.src).toBe(SUB_M3U8)
  })

  test('falls back to second server (HD-2) and forwards ?s=bcdn to getSources', async () => {
    const routes = await buildFullRoutes()
    routes[EMBED_SUB_1] = '<html><body>missing media id</body></html>'
    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new AniyanProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...baseLookup,
      preferredAudio: ['sub'],
    })

    expect(urls).toContain(EMBED_SUB_1)
    expect(urls).toContain(EMBED_SUB_2)
    expect(urls).toContain(GET_SOURCES_SUB_2)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      serverName: 'Aniyan HD-2 (SUB)',
      quality: '1080p',
      src: SUB_ALT_M3U8,
    })
  })

  test('respects preferredAudio filtering (sub only, dub only, empty)', async () => {
    const routes = await buildFullRoutes()

    const { fetchImpl: subFetch, urls: subUrls } = createMockFetch(routes)
    const subOnly = await new AniyanProvider({
      fetchImpl: subFetch,
    }).resolveEpisode({
      ...baseLookup,
      preferredAudio: ['sub'],
    })
    expect(subOnly.sources.map((s) => s.audio)).toEqual(['sub'])
    expect(subUrls).not.toContain(EMBED_DUB_1)

    const { fetchImpl: dubFetch, urls: dubUrls } = createMockFetch(routes)
    const dubOnly = await new AniyanProvider({
      fetchImpl: dubFetch,
    }).resolveEpisode({
      ...baseLookup,
      preferredAudio: ['dub'],
    })
    expect(dubOnly.sources.map((s) => s.audio)).toEqual(['dub'])
    expect(dubUrls).not.toContain(EMBED_SUB_1)

    const { fetchImpl: emptyFetch, urls: emptyUrls } = createMockFetch(routes)
    const none = await new AniyanProvider({
      fetchImpl: emptyFetch,
    }).resolveEpisode({
      ...baseLookup,
      preferredAudio: [],
    })
    expect(none).toEqual({ sources: [], subtitles: [] })
    expect(emptyUrls).toHaveLength(0)
  })

  test('uses embedFetchImpl separately from site fetchImpl', async () => {
    const allRoutes = await buildFullRoutes()
    const siteRoutes: Record<string, string> = {
      [BROWSE_FRIEREN_URL]: allRoutes[BROWSE_FRIEREN_URL]!,
      [ANIME_FRIEREN_URL]: allRoutes[ANIME_FRIEREN_URL]!,
      [SERVERS_EP1_URL]: allRoutes[SERVERS_EP1_URL]!,
    }
    const embedRoutes: Record<string, string> = {
      [EMBED_SUB_1]: allRoutes[EMBED_SUB_1]!,
      [GET_SOURCES_SUB_1]: allRoutes[GET_SOURCES_SUB_1]!,
    }

    const { fetchImpl, urls: siteUrls } = createMockFetch(siteRoutes)
    const { fetchImpl: embedFetchImpl, urls: embedUrls } =
      createMockFetch(embedRoutes)

    const provider = new AniyanProvider({ fetchImpl, embedFetchImpl })
    const result = await provider.resolveEpisode({
      ...baseLookup,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(SUB_M3U8)
    expect(siteUrls).not.toContain(EMBED_SUB_1)
    expect(embedUrls).toEqual([EMBED_SUB_1, GET_SOURCES_SUB_1])
  })

  test('caches slug and chapters across episode lookups for the same series', async () => {
    const { fetchImpl, urls } = createMockFetch(await buildFullRoutes())
    const provider = new AniyanProvider({ fetchImpl })

    const ep1 = await provider.resolveEpisode({
      ...baseLookup,
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })
    const ep2 = await provider.resolveEpisode({
      ...baseLookup,
      episodeNumber: 2,
      preferredAudio: ['sub'],
    })

    expect(ep1.sources[0]?.src).toBe(SUB_M3U8)
    expect(ep2.sources[0]?.src).toBe(EP2_M3U8)
    expect(urls.filter((u) => u.includes('/data/browse'))).toHaveLength(1)
    expect(urls.filter((u) => u.includes('/data/anime'))).toHaveLength(1)
  })

  test('falls back to up to 2 Latin synonyms when primary title misses', async () => {
    const routes = await buildFullRoutes()
    const primaryUrl = `${ORIGIN}/data/browse?keyword=${encodeURIComponent('Frieren Missing Primary')}`
    routes[primaryUrl] = JSON.stringify({ anime: [] })

    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new AniyanProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      malId: 52991,
      title: 'Frieren Missing Primary',
      synonyms: ['葬送のフリーレン', 'Sousou no Frieren', 'Extra Synonym'],
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(urls).toContain(primaryUrl)
    expect(urls).toContain(BROWSE_FRIEREN_URL)
    expect(
      urls.some((u) => u.includes(encodeURIComponent('葬送のフリーレン')))
    ).toBe(false)
  })

  test('never throws and degrades to empty result on errors or invalid input', async () => {
    const { fetchImpl: notFoundFetch } = createMockFetch({})
    const notFoundProvider = new AniyanProvider({ fetchImpl: notFoundFetch })
    expect(await notFoundProvider.resolveEpisode(baseLookup)).toEqual({
      sources: [],
      subtitles: [],
    })

    const { fetchImpl: badJsonFetch } = createMockFetch({
      [BROWSE_FRIEREN_URL]: 'not valid json {{{',
    })
    const badJsonProvider = new AniyanProvider({ fetchImpl: badJsonFetch })
    expect(await badJsonProvider.resolveEpisode(baseLookup)).toEqual({
      sources: [],
      subtitles: [],
    })

    const throwingFetch = (async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof fetch
    const throwingProvider = new AniyanProvider({ fetchImpl: throwingFetch })
    expect(await throwingProvider.resolveEpisode(baseLookup)).toEqual({
      sources: [],
      subtitles: [],
    })

    expect(
      await notFoundProvider.resolveEpisode({
        ...baseLookup,
        episodeNumber: 0,
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await notFoundProvider.resolveEpisode({
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })
  })
})

describe('AniyanProvider skipTimes', () => {
  test('sends the intro and outro of the file on that source only', async () => {
    const routes = await buildFullRoutes()
    routes[GET_SOURCES_SUB_1] = JSON.stringify({
      ...JSON.parse(routes[GET_SOURCES_SUB_1] as string),
      intro: { start: 58, end: 148 },
      outro: { start: 1290, end: 1379 },
    })
    routes[GET_SOURCES_DUB_1] = JSON.stringify({
      ...JSON.parse(routes[GET_SOURCES_DUB_1] as string),
      intro: { start: 0, end: 0 },
      outro: 'bad',
    })
    const { fetchImpl } = createMockFetch(routes)

    const result = await new AniyanProvider({ fetchImpl }).resolveEpisode(
      baseLookup
    )

    expect(result.sources).toHaveLength(2)
    expect(result.sources[0]?.skipTimes).toEqual([
      { kind: 'Opening', startSeconds: 58, endSeconds: 148 },
      { kind: 'Ending', startSeconds: 1290, endSeconds: 1379 },
    ])
    expect('skipTimes' in (result.sources[1] as object)).toBe(false)
  })
})
