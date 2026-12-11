import { describe, expect, test } from 'bun:test'
import { JkAnimeProvider } from '../src/libs/video-providers/jkanime-provider.js'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'

interface RecordedRequest {
  readonly url: string
  readonly headers: Headers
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
    const recorded: RecordedRequest = { url, headers }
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
      headers: { 'content-type': 'text/html; charset=utf-8' },
    })
  }) as typeof fetch

  return { fetchImpl, requests }
}

describe('JkAnimeProvider', () => {
  test('matches exact normalized title and rejects unrelated OVA/movie candidates', async () => {
    const searchUrl = 'https://jkanime.net/buscar/Sousou_no_Frieren/'
    const searchHtml = `
      <div class="anime__item">
        <h5><a href="https://jkanime.net/sousou-no-frieren-ova/">Sousou no Frieren OVA</a></h5>
        <h5><a href="https://jkanime.net/sousou-no-frieren-movie/">Sousou no Frieren: The Movie</a></h5>
      </div>
    `

    const { fetchImpl, requests } = createMockFetch({
      [searchUrl]: searchHtml,
    })

    const provider = new JkAnimeProvider({ fetchImpl })
    const slug = await provider.resolveSlug('Sousou no Frieren')

    expect(slug).toBeNull()
    expect(requests.map((r) => r.url)).toEqual([searchUrl])

    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
    })
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('resolves full flow: search -> episode HTML -> jkplayer/um -> direct .m3u8 and caches slug', async () => {
    const searchUrl = 'https://jkanime.net/buscar/Bocchi_the_Rock!/'
    const episode1Url = 'https://jkanime.net/bocchi-the-rock/1/'
    const episode2Url = 'https://jkanime.net/bocchi-the-rock/2/'
    const umIframe1Url = 'https://jkanime.net/jkplayer/um?e=ep1token'
    const umIframe2Url = 'https://jkanime.net/jkplayer/um?e=ep2token'
    const m3u8Url1 = 'https://playmudos.com/hls/bocchi-1/master.m3u8?token=abc'
    const m3u8Url2 = 'https://playmudos.com/hls/bocchi-2/master.m3u8?token=def'

    const searchHtml = `
      <div class="anime__item">
        <h5><a href="https://jkanime.net/bocchi-the-rock-recap/">Bocchi the Rock! Recap</a></h5>
        <h5><a href="https://jkanime.net/bocchi-the-rock/">  Bocchi the Rock  </a></h5>
      </div>
    `

    const episode1Html = `
      <script>
        var video = [];
        video[0] = '<iframe class="player_conte" src="${umIframe1Url}" width="100%" height="100%" frameborder="0" allowfullscreen></iframe>';
        video[1] = '<iframe class="player_conte" src="https://jkanime.net/jkplayer/umv?e=ep1fallback" width="100%" height="100%" frameborder="0" allowfullscreen></iframe>';
      </script>
    `

    const episode2Html = `
      <script>
        var video = [];
        video[0] = '<iframe class="player_conte" src="${umIframe2Url}" width="100%" height="100%" frameborder="0" allowfullscreen></iframe>';
      </script>
    `

    const { fetchImpl, requests } = createMockFetch({
      [searchUrl]: searchHtml,
      [episode1Url]: episode1Html,
      [umIframe1Url]: `<script>const source = "${m3u8Url1}";</script>`,
      [episode2Url]: episode2Html,
      [umIframe2Url]: `<script>const source = "${m3u8Url2}";</script>`,
    })

    const provider = new JkAnimeProvider({ fetchImpl })
    const result1 = await provider.resolveEpisode({
      anilistId: 130003,
      episodeNumber: 1,
      title: 'Bocchi the Rock!',
    })

    expect(result1).toEqual({
      sources: [
        {
          provider: 'jkanime',
          serverName: 'Desu (ES)',
          audio: 'sub',
          format: 'hls',
          quality: null,
          src: m3u8Url1,
          headers: {
            Referer: 'https://jkanime.net/',
            Origin: 'https://jkanime.net',
          },
          priority: 30,
          audioLanguage: 'ja',
          hardsubLanguage: 'es',
        },
      ],
      subtitles: [],
    })

    const iframeReq = requests.find((r) => r.url === umIframe1Url)
    expect(iframeReq?.headers.get('referer')).toBe(episode1Url)
    expect(iframeReq?.headers.get('user-agent')).toBeTruthy()

    // Second episode for the same anilistId should hit the in-memory slug cache without searching again
    const result2 = await provider.resolveEpisode({
      anilistId: 130003,
      episodeNumber: 2,
      title: 'Bocchi the Rock!',
    })
    expect(result2.sources).toHaveLength(1)
    expect(result2.sources[0]?.src).toBe(m3u8Url2)
    expect(requests.filter((r) => r.url === searchUrl)).toHaveLength(1)
  })

  test('falls back from jkplayer/um to jkplayer/umv when um has no .m3u8', async () => {
    const searchUrl = 'https://jkanime.net/buscar/Sousou_no_Frieren/'
    const episodeUrl = 'https://jkanime.net/sousou-no-frieren/5/'
    const umIframeUrl = 'https://jkanime.net/jkplayer/um?e=broken'
    const umvIframeUrl = 'https://jkanime.net/jkplayer/umv?e=working'
    const fallbackM3u8 = 'https://playmudos.com/hls/frieren-5/index.m3u8'

    const searchHtml = `<a href="https://jkanime.net/sousou-no-frieren/">Sousou no Frieren</a>`
    const episodeHtml = `
      <script>
        video[0] = '<iframe src="${umIframeUrl}"></iframe>';
        video[1] = '<iframe src="${umvIframeUrl}"></iframe>';
      </script>
    `

    const { fetchImpl, requests } = createMockFetch({
      [searchUrl]: searchHtml,
      [episodeUrl]: episodeHtml,
      [umIframeUrl]: '<html><body>Video unavailable</body></html>',
      [umvIframeUrl]: `<video src="${fallbackM3u8}"></video>`,
    })

    const provider = new JkAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 5,
      title: 'Sousou no Frieren',
    })

    expect(requests.map((r) => r.url)).toEqual([
      searchUrl,
      episodeUrl,
      umIframeUrl,
      umvIframeUrl,
    ])
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(fallbackM3u8)
    expect(result.sources[0]?.provider).toBe('jkanime')
    expect(result.sources[0]?.priority).toBe(30)
  })

  test('respects preferredAudio: ["dub"] and returns empty without making network requests', async () => {
    const { fetchImpl, requests } = createMockFetch({})
    const provider = new JkAnimeProvider({ fetchImpl })

    const result = await provider.resolveEpisode({
      anilistId: 154587,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
      preferredAudio: ['dub'],
    })

    expect(result).toEqual({ sources: [], subtitles: [] })
    expect(requests).toHaveLength(0)
  })

  test('returns graceful empty result on 404 and network errors without throwing', async () => {
    const searchUrl = 'https://jkanime.net/buscar/Missing_Anime/'
    const { fetchImpl: notFoundFetch } = createMockFetch({
      [searchUrl]: () => new Response('Not Found', { status: 404 }),
    })

    const provider404 = new JkAnimeProvider({ fetchImpl: notFoundFetch })
    const res404 = await provider404.resolveEpisode({
      anilistId: 1,
      episodeNumber: 1,
      title: 'Missing Anime',
    })
    expect(res404).toEqual({ sources: [], subtitles: [] })

    const networkErrorFetch = (async () => {
      throw new Error('ECONNRESET')
    }) as unknown as typeof fetch

    const providerErr = new JkAnimeProvider({ fetchImpl: networkErrorFetch })
    const resErr = await providerErr.resolveEpisode({
      anilistId: 2,
      episodeNumber: 1,
      title: 'Network Fail',
    })
    expect(resErr).toEqual({ sources: [], subtitles: [] })
  })

  test('works alongside another provider in ProviderRegistry via Promise.allSettled', async () => {
    const searchUrl = 'https://jkanime.net/buscar/Frieren/'
    const episodeUrl = 'https://jkanime.net/frieren/1/'
    const umIframeUrl = 'https://jkanime.net/jkplayer/um?e=f1'
    const m3u8Url = 'https://playmudos.com/hls/frieren-1/master.m3u8'

    const { fetchImpl } = createMockFetch({
      [searchUrl]: '<a href="https://jkanime.net/frieren/">Frieren</a>',
      [episodeUrl]: `video[0] = '<iframe src="${umIframeUrl}"></iframe>';`,
      [umIframeUrl]: `file: "${m3u8Url}"`,
    })

    const jkProvider = new JkAnimeProvider({ fetchImpl })
    const registry = new ProviderRegistry([jkProvider])
    const result = await registry.resolveAll({
      anilistId: 154587,
      episodeNumber: 1,
      title: 'Frieren',
    })

    expect(result.providers).toEqual(['jkanime'])
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(m3u8Url)
  })

  test('resolves via synonym fallback query while rejecting unrelated OVA/movie titles', async () => {
    const primarySearchUrl =
      'https://jkanime.net/buscar/Kami_no_Tou%3A_Koubou-sen/'
    const synonymSearchUrl = 'https://jkanime.net/buscar/Tower_of_God_Season_2/'
    const episode1Url = 'https://jkanime.net/tower-of-god-season-2/1/'
    const episode2Url = 'https://jkanime.net/tower-of-god-season-2/2/'
    const umIframe1Url = 'https://jkanime.net/jkplayer/um?e=tog1'
    const umIframe2Url = 'https://jkanime.net/jkplayer/um?e=tog2'
    const m3u8Url1 = 'https://playmudos.com/hls/tog-s2-1/master.m3u8'
    const m3u8Url2 = 'https://playmudos.com/hls/tog-s2-2/master.m3u8'

    const primarySearchHtml = `
      <div class="anime__item">
        <h5><a href="https://jkanime.net/kami-no-tou-ova/">Kami no Tou OVA</a></h5>
        <h5><a href="https://jkanime.net/kami-no-tou-movie/">Kami no Tou: The Movie</a></h5>
      </div>
    `
    const synonymSearchHtml = `
      <div class="anime__item">
        <h5><a href="https://jkanime.net/tower-of-god-ova/">Tower of God OVA</a></h5>
        <h5><a href="https://jkanime.net/tower-of-god-season-2/">Tower of God Season 2</a></h5>
      </div>
    `

    const { fetchImpl, requests } = createMockFetch({
      [primarySearchUrl]: primarySearchHtml,
      [synonymSearchUrl]: synonymSearchHtml,
      [episode1Url]: `video[0] = '<iframe src="${umIframe1Url}"></iframe>';`,
      [umIframe1Url]: `file: "${m3u8Url1}"`,
      [episode2Url]: `video[0] = '<iframe src="${umIframe2Url}"></iframe>';`,
      [umIframe2Url]: `file: "${m3u8Url2}"`,
    })

    const provider = new JkAnimeProvider({ fetchImpl })
    const result1 = await provider.resolveEpisode({
      anilistId: null,
      malId: 52635,
      episodeNumber: 1,
      title: 'Kami no Tou: Koubou-sen',
      synonyms: ['神之塔', 'Tower of God Season 2'],
    })

    expect(result1.sources).toHaveLength(1)
    expect(result1.sources[0]?.src).toBe(m3u8Url1)
    expect(requests.map((r) => r.url)).toEqual([
      primarySearchUrl,
      synonymSearchUrl,
      episode1Url,
      umIframe1Url,
    ])

    // Second episode with same malId should hit cache without searching again
    const result2 = await provider.resolveEpisode({
      anilistId: null,
      malId: 52635,
      episodeNumber: 2,
      title: 'Kami no Tou: Koubou-sen',
      synonyms: ['神之塔', 'Tower of God Season 2'],
    })
    expect(result2.sources).toHaveLength(1)
    expect(result2.sources[0]?.src).toBe(m3u8Url2)
    expect(requests.filter((r) => r.url.includes('/buscar/'))).toHaveLength(2)

    // Still rejects when neither primary nor synonyms match unrelated OVA/movie
    const rejectProvider = new JkAnimeProvider({
      fetchImpl: createMockFetch({
        [primarySearchUrl]: primarySearchHtml,
        [synonymSearchUrl]:
          '<a href="https://jkanime.net/tower-of-god-movie/">Tower of God Movie</a>',
      }).fetchImpl,
    })
    const rejected = await rejectProvider.resolveEpisode({
      anilistId: null,
      malId: 52635,
      episodeNumber: 1,
      title: 'Kami no Tou: Koubou-sen',
      synonyms: ['Tower of God Season 2'],
    })
    expect(rejected).toEqual({ sources: [], subtitles: [] })
  })
})
