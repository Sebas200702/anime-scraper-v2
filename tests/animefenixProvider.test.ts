import { describe, expect, test } from 'bun:test'
import {
  ANIMEFENIX_PRIORITY,
  AnimeFenixProvider,
} from '../src/libs/video-providers/animefenix-provider.js'

const ORIGIN = 'https://ww1.animefenix.vip'
const SEARCH_FRIEREN = `${ORIGIN}/animes?buscar=${encodeURIComponent('Sousou no Frieren')}`
const EPISODE_FRIEREN = `${ORIGIN}/ver/sousou-no-frieren-3`
const YOURUPLOAD = 'https://www.yourupload.com/embed/fenix123'
const MP4UPLOAD = 'https://www.mp4upload.com/embed-fenix456.html'
const SW_EMBED = 'https://streamwish.to/e/unsupported999'

const SEARCH_HTML = `
<div class="list-series">
  <article class="serie-card">
    <a href="/animes?genre=fantasy">Fantasy</a>
    <a href="/ver/sousou-no-frieren-2nd-season-1">Latest</a>
    <a href="${ORIGIN}/sousou-no-frieren-2nd-season">
      <h3 class="title">Sousou no Frieren 2nd Season</h3>
    </a>
  </article>
  <article class="serie-card">
    <a href="/animes?q=ignored">Ignored</a>
    <a href="/sousou-no-frieren">
      <h3 class="title"><span>Sousou</span> no Frieren</h3>
    </a>
  </article>
</div>
`

const EPISODE_HTML = `
<script>
  var tabsArray = {};
  tabsArray['1'] = "<iframe src='https:\\/\\/streamwish.to\\/e\\/unsupported999' frameborder='0'></iframe>";
  tabsArray['2'] = "<iframe src='/stream/amz.php?url=${encodeURIComponent(MP4UPLOAD)}&amp;v=1' frameborder='0'></iframe>";
  tabsArray['3'] = "<iframe src='https:\\/\\/www.yourupload.com\\/embed\\/fenix123' allowfullscreen></iframe>";
  tabsArray['4'] = "<iframe src='/redirect.php?id=opaque123'></iframe>";
</script>
`

const YOURUPLOAD_HTML =
  '<meta property="og:video" content="https://vidcache.net/fenix/video.mp4">'
const MP4UPLOAD_HTML =
  '<video src="https://a4.mp4upload.com:183/d/fenix/video.mp4"></video>'

const createMockFetch = (routes: Record<string, string | (() => Response)>) => {
  const urls: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    urls.push(url)
    const handler = routes[url]
    if (handler === undefined) return new Response('not found', { status: 404 })
    if (typeof handler === 'function') return handler()
    return new Response(handler, { status: 200 })
  }) as typeof fetch
  return { fetchImpl, urls }
}

const fullRoutes = (): Record<string, string> => ({
  [SEARCH_FRIEREN]: SEARCH_HTML,
  [EPISODE_FRIEREN]: EPISODE_HTML,
  [YOURUPLOAD]: YOURUPLOAD_HTML,
  [MP4UPLOAD]: MP4UPLOAD_HTML,
})

const lookup = {
  anilistId: 154587,
  title: 'Sousou no Frieren',
  episodeNumber: 3,
}

describe('AnimeFenixProvider', () => {
  test('search -> pickSeries -> /ver/<slug>-<ep> -> tabsArray embed resolution', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new AnimeFenixProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(provider.id).toBe('animefenix')
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toEqual({
      provider: 'animefenix',
      serverName: 'AnimeFenix (SUB ES)',
      audio: 'sub',
      format: 'mp4',
      quality: null,
      src: 'https://vidcache.net/fenix/video.mp4',
      headers: {
        Referer: 'https://yourupload.com',
      },
      priority: ANIMEFENIX_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(result.subtitles).toEqual([])
    expect(urls).toContain(YOURUPLOAD)
    expect(urls).not.toContain(MP4UPLOAD)
    expect(urls).not.toContain(SW_EMBED)
  })

  test('orders embeds and falls back to unwrapped redirector embed when first fails', async () => {
    const routes = fullRoutes()
    routes[YOURUPLOAD] =
      '<html><meta property="og:video" content="/embed/novideo.mp4"></html>'
    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new AnimeFenixProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(urls).toContain(YOURUPLOAD)
    expect(urls).toContain(MP4UPLOAD)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      provider: 'animefenix',
      serverName: 'AnimeFenix (SUB ES)',
      audio: 'sub',
      format: 'mp4',
      src: 'https://a4.mp4upload.com:183/d/fenix/video.mp4',
      priority: ANIMEFENIX_PRIORITY,
    })
  })

  test('extracts direct iframe and unwraps redirect.php link parameter', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: `
        <article>
          <a href="${ORIGIN}/sousou-no-frieren" title="Sousou no Frieren">
            <img src="/cover.jpg" alt="cover">
          </a>
        </article>
      `,
      [EPISODE_FRIEREN]: `
        <div class="player">
          <iframe src="${ORIGIN}/redirect.php?link=${encodeURIComponent(YOURUPLOAD)}"></iframe>
        </div>
      `,
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new AnimeFenixProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://vidcache.net/fenix/video.mp4')
  })

  test('uses embedFetchImpl for embed resolution when provided separately', async () => {
    const pageMock = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
      [EPISODE_FRIEREN]: EPISODE_HTML,
    })
    const embedMock = createMockFetch({
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new AnimeFenixProvider({
      fetchImpl: pageMock.fetchImpl,
      embedFetchImpl: embedMock.fetchImpl,
    })
    const result = await provider.resolveEpisode(lookup)

    expect(result.sources).toHaveLength(1)
    expect(pageMock.urls).toEqual([SEARCH_FRIEREN, EPISODE_FRIEREN])
    expect(embedMock.urls).toEqual([YOURUPLOAD])
  })

  test('preferredAudio dub skips fetching and returns empty', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new AnimeFenixProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['dub'],
    })

    expect(result).toEqual({ sources: [], subtitles: [] })
    expect(urls).toEqual([])
  })

  test('preferredAudio sub resolves normally', async () => {
    const { fetchImpl } = createMockFetch(fullRoutes())
    const provider = new AnimeFenixProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.audio).toBe('sub')
  })

  test('falls back to Latin synonyms and decodes HTML entities in titles', async () => {
    const primarySearch = `${ORIGIN}/animes?buscar=${encodeURIComponent("Frieren: Beyond Journey's End")}`
    const synonymSearch = `${ORIGIN}/animes?buscar=${encodeURIComponent('Sousou no Frieren')}`
    const { fetchImpl, urls } = createMockFetch({
      [primarySearch]: '<div class="list-series"></div>',
      [synonymSearch]: `
        <article>
          <a href="/sousou-no-frieren">
            <h3>Frieren: Beyond Journey&#039;s End</h3>
          </a>
        </article>
      `,
      [EPISODE_FRIEREN]: EPISODE_HTML,
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new AnimeFenixProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      malId: 52991,
      title: "Frieren: Beyond Journey's End",
      synonyms: ['葬送のフリーレン', 'Sousou no Frieren', 'Extra Unused'],
      episodeNumber: 3,
    })

    expect(result.sources).toHaveLength(1)
    expect(urls).toContain(primarySearch)
    expect(urls).toContain(synonymSearch)
    expect(
      urls.some((u) => u.includes(encodeURIComponent('葬送のフリーレン')))
    ).toBe(false)
  })

  test('caches slug across episode lookups for the same series', async () => {
    const episode4 = `${ORIGIN}/ver/sousou-no-frieren-4`
    const { fetchImpl, urls } = createMockFetch({
      ...fullRoutes(),
      [episode4]: EPISODE_HTML,
    })
    const provider = new AnimeFenixProvider({ fetchImpl })

    const first = await provider.resolveEpisode(lookup)
    const second = await provider.resolveEpisode({
      ...lookup,
      episodeNumber: 4,
    })

    expect(first.sources).toHaveLength(1)
    expect(second.sources).toHaveLength(1)
    expect(urls.filter((u) => u === SEARCH_FRIEREN)).toHaveLength(1)
    expect(urls).toContain(episode4)
  })

  test('404 on search returns empty', async () => {
    const { fetchImpl } = createMockFetch({})
    const result = await new AnimeFenixProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('404 on episode returns empty', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
    })
    const result = await new AnimeFenixProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('opaque internal redirector and non-http iframes return empty', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
      [EPISODE_FRIEREN]: `
        <script>
          tabsArray['1'] = "<iframe src='/redirect.php?id=abc'></iframe>";
          tabsArray['2'] = "<iframe src='javascript:alert(1)'></iframe>";
        </script>
      `,
    })
    const result = await new AnimeFenixProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('resolves live ./slug-code hrefs and POST /fnx hex-encrypted embeds', async () => {
    const toHex = (value: string): string =>
      Buffer.from(value, 'utf8').toString('hex')
    const fnxUrl = `${ORIGIN}/fnx`
    const codedEp = `${ORIGIN}/ver/sousou-no-frieren-1-j0QC`
    let postedBody = ''

    const fetchImpl = (async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === SEARCH_FRIEREN) {
        return new Response(
          `<article class="li">
            <figure class="i"><a href="./sousou-no-frieren-j0QC"><u>2023</u></a></figure>
            <h3 class="h"><a href="./sousou-no-frieren-j0QC">Sousou no Frieren</a></h3>
          </article>`,
          { status: 200 }
        )
      }
      if (url === codedEp) {
        return new Response(
          '<ul class="opt" data-encrypt="333831332d31"></ul>',
          { status: 200 }
        )
      }
      if (url === fnxUrl && init?.method === 'POST') {
        postedBody = String(init.body ?? '')
        return new Response(
          `<li encrypt="${toHex(MP4UPLOAD)}"><b>mp4upload</b></li>`,
          { status: 200 }
        )
      }
      if (url === MP4UPLOAD) {
        return new Response(MP4UPLOAD_HTML, { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch

    const provider = new AnimeFenixProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      title: 'Sousou no Frieren',
      episodeNumber: 1,
    })

    expect(postedBody).toBe('acc=opt&i=333831332d31')
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(
      'https://a4.mp4upload.com:183/d/fenix/video.mp4'
    )
  })

  test('network failure returns empty and never throws', async () => {
    const fetchImpl = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    const result = await new AnimeFenixProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })
})
