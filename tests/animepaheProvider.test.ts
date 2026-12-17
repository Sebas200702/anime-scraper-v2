import { describe, expect, test } from 'bun:test'
import {
  ANIMEPAHE_PRIORITY,
  AnimePaheProvider,
  extractKwikStreamUrl,
} from '../src/libs/video-providers/animepahe-provider.js'

const ORIGIN = 'https://animepahe.ru'
const ANIME_SESSION = 'frieren-session-uuid'
const EP3_SESSION = 'ep3-session-hash'
const EP35_SESSION = 'ep35-session-hash'

const KWIK_SUB_1080 = 'https://kwik.si/e/sub1080'
const KWIK_SUB_720 = 'https://kwik.si/e/sub720'
const KWIK_SUB_360 = 'https://kwik.si/e/sub360'
const KWIK_DUB_1080 = 'https://kwik.cx/e/dub1080'
const KWIK_DUB_720 = 'https://kwik.cx/e/dub720'

const SUB_1080_M3U8 =
  'https://vault-12.uwucdn.top/stream/12/01/sub1080/uwu.m3u8'
const SUB_720_M3U8 = 'https://vault-12.uwucdn.top/stream/12/01/sub720/uwu.m3u8'
const DUB_1080_M3U8 =
  'https://vault-08.owocdn.top/stream/08/02/dub1080/uwu.m3u8'

const buildPackedKwikHtml = (
  payload: string,
  radix: number,
  count: number,
  symbols: string
): string =>
  `<script>eval(function(p,a,c,k,e,d){e=function(c){return(c<a?'':e(parseInt(c/a)))+((c=c%a)>35?String.fromCharCode(c+29):c.toString(36))};if(!''.replace(/^/,String)){while(c--){d[e(c)]=k[c]||e(c)}k=[function(e){return d[e]}];e=function(){return'\\\\w+'};c=1};while(c--){if(k[c]){p=p.replace(new RegExp('\\\\b'+e(c)+'\\\\b','g'),k[c])}}return p}('${payload}',${radix},${count},'${symbols}'.split('|'),0,{}))</script>`

const PACKED_SUB_1080_HTML = buildPackedKwikHtml(
  "0 1=\\'2://3-4.5.6/7/4/8/9/a.b\\';",
  12,
  12,
  'const|source|https|vault|12|uwucdn|top|stream|01|sub1080|uwu|m3u8'
)

const PACKED_SUB_720_HTML = buildPackedKwikHtml(
  "0 1=\\'2://3-4.5.6/7/4/8/9/a.b\\';",
  12,
  12,
  'const|source|https|vault|12|uwucdn|top|stream|01|sub720|uwu|m3u8'
)

const PACKED_DUB_1080_HTML = buildPackedKwikHtml(
  "0 1=\\'2://3-4.5.6/7/4/8/9/a.b\\';",
  12,
  12,
  'const|source|https|vault|08|owocdn|top|stream|02|dub1080|uwu|m3u8'
)

const SEARCH_FRIEREN_URL = `${ORIGIN}/api?m=search&q=${encodeURIComponent('Sousou no Frieren')}`
const RELEASE_PAGE_1_URL = `${ORIGIN}/api?m=release&id=${ANIME_SESSION}&sort=episode_asc&page=1`
const RELEASE_PAGE_2_URL = `${ORIGIN}/api?m=release&id=${ANIME_SESSION}&sort=episode_asc&page=2`
const PLAY_EP3_URL = `${ORIGIN}/play/${ANIME_SESSION}/${EP3_SESSION}`
const PLAY_EP35_URL = `${ORIGIN}/play/${ANIME_SESSION}/${EP35_SESSION}`

const SEARCH_JSON = JSON.stringify({
  data: [
    {
      session: 'frieren-s2-uuid',
      title: 'Sousou no Frieren 2nd Season',
      year: 2026,
    },
    {
      session: ANIME_SESSION,
      title: 'Sousou no Frieren',
      year: 2023,
    },
    {
      session: 'frieren-ova-uuid',
      title: 'Sousou no Frieren OVA',
      year: 2024,
    },
  ],
})

const RELEASE_PAGE_1_JSON = JSON.stringify({
  per_page: 30,
  last_page: 2,
  data: [
    { episode: 1, session: 'ep1-hash' },
    { episode: 2, session: 'ep2-hash' },
    { episode: 3, session: EP3_SESSION },
  ],
})

const RELEASE_PAGE_2_JSON = JSON.stringify({
  per_page: 30,
  last_page: 2,
  data: [
    { episode: 31, session: 'ep31-hash' },
    { episode: 35, session: EP35_SESSION },
  ],
})

const PLAY_HTML = `
<div id="resolutionMenu" class="dropdown-menu">
  <button data-src="${KWIK_SUB_360}" data-fansub="SubsPlease" data-resolution="360" data-audio="jpn" class="dropdown-item">360p</button>
  <button data-src="${KWIK_SUB_720}" data-fansub="SubsPlease" data-resolution="720" data-audio="jpn" class="dropdown-item">720p</button>
  <button data-src="${KWIK_SUB_1080}" data-fansub="SubsPlease" data-resolution="1080" data-audio="jpn" class="dropdown-item">1080p</button>
  <button data-src="${KWIK_DUB_720}" data-fansub="SubsPlease" data-resolution="720" data-audio="eng" class="dropdown-item">720p eng</button>
  <button data-src="${KWIK_DUB_1080}" data-fansub="SubsPlease" data-resolution="1080" data-audio="eng" class="dropdown-item">1080p eng</button>
</div>
`

interface RecordedRequest {
  readonly url: string
  readonly headers: Record<string, string>
}

const normalizeHeaders = (
  headers: RequestInit['headers']
): Record<string, string> => {
  if (!headers) return {}
  if (headers instanceof Headers) {
    return Object.fromEntries(headers.entries())
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers)
  }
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

const fullRoutes = (): Record<
  string,
  string | (() => Response | Promise<Response>)
> => ({
  [SEARCH_FRIEREN_URL]: SEARCH_JSON,
  [RELEASE_PAGE_1_URL]: RELEASE_PAGE_1_JSON,
  [RELEASE_PAGE_2_URL]: RELEASE_PAGE_2_JSON,
  [PLAY_EP3_URL]: PLAY_HTML,
  [PLAY_EP35_URL]: PLAY_HTML,
  [KWIK_SUB_1080]: PACKED_SUB_1080_HTML,
  [KWIK_SUB_720]: PACKED_SUB_720_HTML,
  [KWIK_DUB_1080]: PACKED_DUB_1080_HTML,
})

const baseLookup = {
  anilistId: 154587,
  title: 'Sousou no Frieren',
  episodeNumber: 3,
}

describe('extractKwikStreamUrl', () => {
  test('unpacks Dean Edwards P.A.C.K.E.R. payload and extracts const source m3u8', () => {
    expect(extractKwikStreamUrl(PACKED_SUB_1080_HTML)).toBe(SUB_1080_M3U8)
  })

  test('supports base-62 tokens (uppercase symbols > 35)', () => {
    // 37 symbols so index 36 maps to 'A' in base-62
    const padding = Array.from({ length: 36 }, (_, i) => `k${i}`).join('|')
    const symbols = `${padding}|m3u8`
    const html = buildPackedKwikHtml(
      "const source=\\'https://vault-01.uwucdn.top/stream/video.A\\';",
      62,
      37,
      symbols
    )
    expect(extractKwikStreamUrl(html)).toBe(
      'https://vault-01.uwucdn.top/stream/video.m3u8'
    )
  })

  test('skips unrelated packed scripts and extracts from the matching one', () => {
    const decoy = buildPackedKwikHtml("0.1(\\'2\\');", 3, 3, 'console|log|ad')
    const combined = `<html>${decoy}${PACKED_DUB_1080_HTML}</html>`
    expect(extractKwikStreamUrl(combined)).toBe(DUB_1080_M3U8)
  })

  test('extracts direct m3u8 URL from unpacked HTML', () => {
    const html = `<script>const source = "https://cdn.example.com/hls/master.m3u8?token=abc";</script>`
    expect(extractKwikStreamUrl(html)).toBe(
      'https://cdn.example.com/hls/master.m3u8?token=abc'
    )
  })

  test('returns null when no m3u8 URL or valid packer payload exists', () => {
    expect(
      extractKwikStreamUrl('<html><body>no video</body></html>')
    ).toBeNull()
    const badRadix = buildPackedKwikHtml("0 1=\\'2\\';", 1, 3, 'a|b|c')
    expect(extractKwikStreamUrl(badRadix)).toBeNull()
  })
})

describe('AnimePaheProvider', () => {
  test('search -> pickSeries -> release page 1 -> play page -> resolves highest-res SUB and DUB', async () => {
    const { fetchImpl, urls, requests } = createMockFetch(fullRoutes())
    const provider = new AnimePaheProvider({ fetchImpl })
    const result = await provider.resolveEpisode(baseLookup)

    expect(provider.id).toBe('animepahe')
    expect(result.subtitles).toEqual([])
    expect(result.sources).toEqual([
      {
        provider: 'animepahe',
        serverName: 'AnimePahe Kwik (SUB)',
        audio: 'sub',
        format: 'hls',
        quality: '1080p',
        src: SUB_1080_M3U8,
        headers: { Referer: 'https://kwik.si/' },
        priority: ANIMEPAHE_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: null,
      },
      {
        provider: 'animepahe',
        serverName: 'AnimePahe Kwik (DUB)',
        audio: 'dub',
        format: 'hls',
        quality: '1080p',
        src: DUB_1080_M3U8,
        headers: { Referer: 'https://kwik.cx/' },
        priority: ANIMEPAHE_PRIORITY,
        audioLanguage: 'en',
        hardsubLanguage: null,
      },
    ])

    // Highest resolution succeeded, so lower resolutions were not fetched
    expect(urls).toContain(KWIK_SUB_1080)
    expect(urls).toContain(KWIK_DUB_1080)
    expect(urls).not.toContain(KWIK_SUB_720)
    expect(urls).not.toContain(KWIK_SUB_360)
    expect(urls).not.toContain(KWIK_DUB_720)

    // Verify AnimePahe site headers include Referer, User-Agent, and DDoS-Guard cookie
    const searchReq = requests.find((r) => r.url === SEARCH_FRIEREN_URL)
    expect(searchReq?.headers.Referer).toBe(`${ORIGIN}/`)
    expect(searchReq?.headers.Cookie).toBe('__ddg1_=;__ddg2_=')
    expect(searchReq?.headers['User-Agent']).toBeTruthy()

    // Verify Kwik embed request sends AnimePahe Referer
    const kwikReq = requests.find((r) => r.url === KWIK_SUB_1080)
    expect(kwikReq?.headers.Referer).toBe(`${ORIGIN}/`)
  })

  test('computes target release page when episode is beyond page 1 and clamps to last_page', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new AnimePaheProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...baseLookup,
      episodeNumber: 35,
      preferredAudio: ['sub'],
    })

    expect(urls).toContain(RELEASE_PAGE_1_URL)
    expect(urls).toContain(RELEASE_PAGE_2_URL)
    expect(urls).toContain(PLAY_EP35_URL)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(SUB_1080_M3U8)
  })

  test('clamps target release page to last_page when episodeNumber exceeds per_page * last_page', async () => {
    const routes = fullRoutes()
    routes[RELEASE_PAGE_2_URL] = JSON.stringify({
      per_page: 30,
      last_page: 2,
      data: [{ episode: 65, session: EP35_SESSION }],
    })
    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new AnimePaheProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...baseLookup,
      episodeNumber: 65,
      preferredAudio: ['sub'],
    })

    expect(urls).toContain(RELEASE_PAGE_2_URL)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(SUB_1080_M3U8)
  })

  test('falls back to lower resolution Kwik candidate when highest resolution fails', async () => {
    const routes = fullRoutes()
    routes[KWIK_SUB_1080] = () => new Response('blocked', { status: 403 })
    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new AnimePaheProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...baseLookup,
      preferredAudio: ['sub'],
    })

    expect(urls).toContain(KWIK_SUB_1080)
    expect(urls).toContain(KWIK_SUB_720)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      audio: 'sub',
      quality: '720p',
      src: SUB_720_M3U8,
    })
  })

  test('parses <a data-src=...> links, defaults missing data-audio to sub, and handles missing resolution', async () => {
    const routes = fullRoutes()
    routes[PLAY_EP3_URL] = `
      <a href="#" data-src="${KWIK_SUB_1080}">Watch</a>
    `
    const { fetchImpl } = createMockFetch(routes)
    const provider = new AnimePaheProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...baseLookup,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      audio: 'sub',
      quality: null,
      src: SUB_1080_M3U8,
    })
  })

  test('respects preferredAudio filtering (sub only, dub only, empty)', async () => {
    const { fetchImpl: subFetch, urls: subUrls } = createMockFetch(fullRoutes())
    const subProvider = new AnimePaheProvider({ fetchImpl: subFetch })
    const subOnly = await subProvider.resolveEpisode({
      ...baseLookup,
      preferredAudio: ['sub'],
    })
    expect(subOnly.sources.map((s) => s.audio)).toEqual(['sub'])
    expect(subUrls).not.toContain(KWIK_DUB_1080)

    const { fetchImpl: dubFetch, urls: dubUrls } = createMockFetch(fullRoutes())
    const dubProvider = new AnimePaheProvider({ fetchImpl: dubFetch })
    const dubOnly = await dubProvider.resolveEpisode({
      ...baseLookup,
      preferredAudio: ['dub'],
    })
    expect(dubOnly.sources.map((s) => s.audio)).toEqual(['dub'])
    expect(dubUrls).not.toContain(KWIK_SUB_1080)

    const { fetchImpl: emptyFetch, urls: emptyUrls } = createMockFetch(
      fullRoutes()
    )
    const emptyProvider = new AnimePaheProvider({ fetchImpl: emptyFetch })
    const none = await emptyProvider.resolveEpisode({
      ...baseLookup,
      preferredAudio: [],
    })
    expect(none).toEqual({ sources: [], subtitles: [] })
    expect(emptyUrls).toHaveLength(0)
  })

  test('uses embedFetchImpl separately from site fetchImpl', async () => {
    const siteRoutes: Record<string, string> = {
      [SEARCH_FRIEREN_URL]: SEARCH_JSON,
      [RELEASE_PAGE_1_URL]: RELEASE_PAGE_1_JSON,
      [PLAY_EP3_URL]: PLAY_HTML,
    }
    const embedRoutes: Record<string, string> = {
      [KWIK_SUB_1080]: PACKED_SUB_1080_HTML,
    }
    const { fetchImpl, urls: siteUrls } = createMockFetch(siteRoutes)
    const { fetchImpl: embedFetchImpl, urls: embedUrls } =
      createMockFetch(embedRoutes)

    const provider = new AnimePaheProvider({ fetchImpl, embedFetchImpl })
    const result = await provider.resolveEpisode({
      ...baseLookup,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(SUB_1080_M3U8)
    expect(siteUrls).not.toContain(KWIK_SUB_1080)
    expect(embedUrls).toEqual([KWIK_SUB_1080])
  })

  test('caches animeSession across episode lookups for the same series', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new AnimePaheProvider({ fetchImpl })

    const ep3 = await provider.resolveEpisode({
      ...baseLookup,
      episodeNumber: 3,
      preferredAudio: ['sub'],
    })
    const ep35 = await provider.resolveEpisode({
      ...baseLookup,
      episodeNumber: 35,
      preferredAudio: ['sub'],
    })

    expect(ep3.sources).toHaveLength(1)
    expect(ep35.sources).toHaveLength(1)
    const searchCalls = urls.filter((u) => u.includes('m=search'))
    expect(searchCalls).toHaveLength(1)
  })

  test('falls back to up to 2 Latin synonyms when primary title misses', async () => {
    const routes = fullRoutes()
    const primarySearch = `${ORIGIN}/api?m=search&q=${encodeURIComponent('Frieren Beyond Journeys End')}`
    routes[primarySearch] = JSON.stringify({ data: [] })

    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new AnimePaheProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      title: 'Frieren Beyond Journeys End',
      synonyms: ['葬送のフリーレン', 'Sousou no Frieren', 'Extra Synonym'],
      episodeNumber: 3,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(urls).toContain(primarySearch)
    expect(urls).toContain(SEARCH_FRIEREN_URL)
    expect(
      urls.some((u) => u.includes(encodeURIComponent('葬送のフリーレン')))
    ).toBe(false)
  })

  test('never throws and degrades to empty result on 404, bad JSON, or network error', async () => {
    const { fetchImpl: notFoundFetch } = createMockFetch({})
    const notFoundProvider = new AnimePaheProvider({ fetchImpl: notFoundFetch })
    expect(await notFoundProvider.resolveEpisode(baseLookup)).toEqual({
      sources: [],
      subtitles: [],
    })

    const { fetchImpl: badJsonFetch } = createMockFetch({
      [SEARCH_FRIEREN_URL]: 'not valid json {{{',
    })
    const badJsonProvider = new AnimePaheProvider({ fetchImpl: badJsonFetch })
    expect(await badJsonProvider.resolveEpisode(baseLookup)).toEqual({
      sources: [],
      subtitles: [],
    })

    const throwingFetch = (async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof fetch
    const throwingProvider = new AnimePaheProvider({ fetchImpl: throwingFetch })
    expect(await throwingProvider.resolveEpisode(baseLookup)).toEqual({
      sources: [],
      subtitles: [],
    })
  })
})
