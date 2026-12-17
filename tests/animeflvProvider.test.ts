import { describe, expect, test } from 'bun:test'
import {
  ANIMEFLV_PRIORITY,
  AnimeFlvProvider,
} from '../src/libs/video-providers/animeflv-provider.js'

const ORIGIN = 'https://www3.animeflv.net'
const SEARCH_FRIEREN = `${ORIGIN}/browse?q=${encodeURIComponent('Sousou no Frieren')}`
const EPISODE_FRIEREN = `${ORIGIN}/ver/sousou-no-frieren-3`
const YOURUPLOAD = 'https://www.yourupload.com/embed/sub123'
const MP4UPLOAD = 'https://www.mp4upload.com/embed-sub456.html'
const SW_EMBED = 'https://streamwish.to/e/unsupported999'

const SEARCH_HTML = `
<ul class="ListAnimes">
  <li>
    <article class="Anime alt B">
      <a href="/anime/sousou-no-frieren-2nd-season">
        <h3 class="Title">Sousou no Frieren 2nd Season</h3>
      </a>
    </article>
  </li>
  <li>
    <article class="Anime alt B">
      <a href="/anime/sousou-no-frieren">
        <h3 class="Title"><span>Sousou</span> no Frieren</h3>
      </a>
    </article>
  </li>
</ul>
`

const EPISODE_HTML = `
<script>
  var anime_info = ["3900","Sousou no Frieren","sousou-no-frieren"];
  var videos = {"SUB":[{"server":"sw","title":"SW","code":"${SW_EMBED}"},{"server":"mp4upload","title":"MP4Upload","url":"${MP4UPLOAD}"},{"server":"yu","title":"YourUpload","code":"${YOURUPLOAD}"}]};
</script>
`

const YOURUPLOAD_HTML =
  '<meta property="og:video" content="https://vidcache.net/sub/video.mp4">'
const MP4UPLOAD_HTML =
  '<video src="https://a4.mp4upload.com:183/d/sub/video.mp4"></video>'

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

describe('AnimeFlvProvider', () => {
  test('browse search -> pickSeries -> /ver/<slug>-<ep> -> SUB embed resolution', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new AnimeFlvProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(provider.id).toBe('animeflv')
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toEqual({
      provider: 'animeflv',
      serverName: 'AnimeFLV (SUB ES)',
      audio: 'sub',
      format: 'mp4',
      quality: null,
      src: 'https://vidcache.net/sub/video.mp4',
      headers: {
        Referer: 'https://yourupload.com',
      },
      priority: ANIMEFLV_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(result.subtitles).toEqual([])
    // orderEmbeds puts YourUpload ahead of MP4Upload and StreamWish
    expect(urls).toContain(YOURUPLOAD)
    expect(urls).not.toContain(MP4UPLOAD)
    expect(urls).not.toContain(SW_EMBED)
  })

  test('orders embeds and falls back to second resolvable embed when first fails', async () => {
    const routes = fullRoutes()
    routes[YOURUPLOAD] =
      '<html><meta property="og:video" content="/embed/novideo.mp4"></html>'
    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new AnimeFlvProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(urls).toContain(YOURUPLOAD)
    expect(urls).toContain(MP4UPLOAD)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      provider: 'animeflv',
      serverName: 'AnimeFLV (SUB ES)',
      audio: 'sub',
      format: 'mp4',
      src: 'https://a4.mp4upload.com:183/d/sub/video.mp4',
      priority: ANIMEFLV_PRIORITY,
    })
  })

  test('uses embedFetchImpl for embed resolution when provided separately', async () => {
    const pageMock = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
      [EPISODE_FRIEREN]: EPISODE_HTML,
    })
    const embedMock = createMockFetch({
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new AnimeFlvProvider({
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
    const provider = new AnimeFlvProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['dub'],
    })

    expect(result).toEqual({ sources: [], subtitles: [] })
    expect(urls).toEqual([])
  })

  test('preferredAudio sub resolves normally', async () => {
    const { fetchImpl } = createMockFetch(fullRoutes())
    const provider = new AnimeFlvProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.audio).toBe('sub')
  })

  test('falls back to Latin synonyms and decodes HTML entities in titles', async () => {
    const primarySearch = `${ORIGIN}/browse?q=${encodeURIComponent("Frieren: Beyond Journey's End")}`
    const synonymSearch = `${ORIGIN}/browse?q=${encodeURIComponent('Sousou no Frieren')}`
    const { fetchImpl, urls } = createMockFetch({
      [primarySearch]: '<ul class="ListAnimes"></ul>',
      [synonymSearch]: `
        <article class="Anime alt B">
          <a href="/anime/sousou-no-frieren">
            <h3 class="Title">Frieren: Beyond Journey&#039;s End</h3>
          </a>
        </article>
      `,
      [EPISODE_FRIEREN]: EPISODE_HTML,
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new AnimeFlvProvider({ fetchImpl })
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
    const provider = new AnimeFlvProvider({ fetchImpl })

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
    const result = await new AnimeFlvProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('404 on episode returns empty', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
    })
    const result = await new AnimeFlvProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('malformed var videos JSON returns empty without throwing', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
      [EPISODE_FRIEREN]: '<script>var videos = {not valid json};</script>',
    })
    const result = await new AnimeFlvProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('missing SUB array or non-http URLs returns empty', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
      [EPISODE_FRIEREN]:
        '<script>var videos = {"SUB":[{"server":"bad","code":"javascript:alert(1)"}]};</script>',
    })
    const result = await new AnimeFlvProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('network failure returns empty and never throws', async () => {
    const fetchImpl = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    const result = await new AnimeFlvProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })
})
