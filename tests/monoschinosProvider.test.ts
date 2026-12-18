import { describe, expect, test } from 'bun:test'
import {
  MONOSCHINOS_PRIORITY,
  MonosChinosProvider,
} from '../src/libs/video-providers/monoschinos-provider.js'

import { ALLANIME_PRIORITY } from '../src/libs/video-providers/allanime-provider.js'
import { ANIMEAV1_PRIORITY } from '../src/libs/video-providers/animeav1-provider.js'
import { ANIMEFENIX_PRIORITY } from '../src/libs/video-providers/animefenix-provider.js'
import { ANIMEFLV_PRIORITY } from '../src/libs/video-providers/animeflv-provider.js'
import {
  ANIMEGRATIS_ES_PRIORITY,
  ANIMEGRATIS_PRIORITY,
} from '../src/libs/video-providers/animegratis-provider.js'
import { ANIMEKAI_PRIORITY } from '../src/libs/video-providers/animekai-provider.js'
import {
  ANIMEONLINE_ES_PRIORITY,
  ANIMEONLINE_PRIORITY,
} from '../src/libs/video-providers/animeonline-provider.js'
import { ANIMEPAHE_PRIORITY } from '../src/libs/video-providers/animepahe-provider.js'
import { ANIYAN_PRIORITY } from '../src/libs/video-providers/aniyan-provider.js'
import {
  HENAOJARA_ES_PRIORITY,
  HENAOJARA_PRIORITY,
} from '../src/libs/video-providers/henaojara-provider.js'
import { JKANIME_PRIORITY } from '../src/libs/video-providers/jkanime-provider.js'
import { JUSTANIME_PRIORITY } from '../src/libs/video-providers/justanime-provider.js'
import {
  LATANIME_ES_PRIORITY,
  LATANIME_PRIORITY,
} from '../src/libs/video-providers/latanime-provider.js'
import { NINEANIME_PRIORITY } from '../src/libs/video-providers/nineanime-provider.js'
import { TATAKAI_PRIORITY } from '../src/libs/video-providers/tatakai-provider.js'
import { TIOANIME_PRIORITY } from '../src/libs/video-providers/tioanime-provider.js'

const ORIGIN = 'https://monoschinos.st'
const SEARCH_FRIEREN = `${ORIGIN}/buscar?q=${encodeURIComponent('Sousou no Frieren')}`
const EPISODE_FRIEREN = `${ORIGIN}/ver/sousou-no-frieren-episodio-3`
const YOURUPLOAD = 'https://www.yourupload.com/embed/mc123'
const MP4UPLOAD = 'https://www.mp4upload.com/embed-mc456.html'
const SW_EMBED = 'https://streamwish.to/e/unsupported999'

const b64 = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64')

const SEARCH_HTML = `
<div class="row">
  <div class="col">
    <a href="${ORIGIN}/anime/sousou-no-frieren-2nd-season">
      <h3 class="seristitles">Sousou no Frieren 2nd Season</h3>
    </a>
  </div>
  <div class="col">
    <a href="/anime/sousou-no-frieren">
      <h3 class="seristitles"><span>Sousou</span> no Frieren</h3>
    </a>
  </div>
</div>
`

const EPISODE_HTML = `
<ul class="dropcaps">
  <li><button data-player="${b64(SW_EMBED)}">SW</button></li>
  <li><button data-player="${b64(MP4UPLOAD)}">MP4Upload</button></li>
  <li><button data-player="${b64(YOURUPLOAD)}">YourUpload</button></li>
  <li><button data-player="${b64('javascript:alert(1)')}">Bad</button></li>
</ul>
`

const YOURUPLOAD_HTML =
  '<meta property="og:video" content="https://vidcache.net/mc/video.mp4">'
const MP4UPLOAD_HTML =
  '<video src="https://a4.mp4upload.com:183/d/mc/video.mp4"></video>'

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

describe('MonosChinosProvider', () => {
  test('buscar search -> pickSeries -> /ver/<slug>-episodio-<ep> -> base64 data-player resolution', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new MonosChinosProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(provider.id).toBe('monoschinos')
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toEqual({
      provider: 'monoschinos',
      serverName: 'MonosChinos (SUB ES)',
      audio: 'sub',
      format: 'mp4',
      quality: null,
      src: 'https://vidcache.net/mc/video.mp4',
      headers: {
        Referer: 'https://yourupload.com',
      },
      priority: MONOSCHINOS_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(result.subtitles).toEqual([])
    expect(urls).toContain(YOURUPLOAD)
    expect(urls).not.toContain(MP4UPLOAD)
    expect(urls).not.toContain(SW_EMBED)
  })

  test('orders embeds and falls back to second resolvable embed when first fails', async () => {
    const routes = fullRoutes()
    routes[YOURUPLOAD] =
      '<html><meta property="og:video" content="/embed/novideo.mp4"></html>'
    const { fetchImpl, urls } = createMockFetch(routes)
    const provider = new MonosChinosProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(urls).toContain(YOURUPLOAD)
    expect(urls).toContain(MP4UPLOAD)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      provider: 'monoschinos',
      serverName: 'MonosChinos (SUB ES)',
      audio: 'sub',
      format: 'mp4',
      src: 'https://a4.mp4upload.com:183/d/mc/video.mp4',
      priority: MONOSCHINOS_PRIORITY,
    })
  })

  test('falls back to iframe src when no data-player attributes exist', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: `
        <a href="${ORIGIN}/anime/sousou-no-frieren" title="Sousou no Frieren">
          <img src="/cover.jpg">
        </a>
      `,
      [EPISODE_FRIEREN]: `<iframe src="${YOURUPLOAD}" frameborder="0"></iframe>`,
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new MonosChinosProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://vidcache.net/mc/video.mp4')
  })

  test('parses titles from h2 and plain link text', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: `
        <a href="/anime/other-show"><h2>Other Show</h2></a>
        <a href="/anime/sousou-no-frieren">Sousou no Frieren</a>
      `,
      [EPISODE_FRIEREN]: EPISODE_HTML,
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new MonosChinosProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://vidcache.net/mc/video.mp4')
  })

  test('uses embedFetchImpl for embed resolution when provided separately', async () => {
    const pageMock = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
      [EPISODE_FRIEREN]: EPISODE_HTML,
    })
    const embedMock = createMockFetch({
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new MonosChinosProvider({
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
    const provider = new MonosChinosProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['dub'],
    })

    expect(result).toEqual({ sources: [], subtitles: [] })
    expect(urls).toEqual([])
  })

  test('preferredAudio sub resolves normally', async () => {
    const { fetchImpl } = createMockFetch(fullRoutes())
    const provider = new MonosChinosProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.audio).toBe('sub')
  })

  test('falls back to Latin synonyms and decodes HTML entities in titles', async () => {
    const primarySearch = `${ORIGIN}/buscar?q=${encodeURIComponent("Frieren: Beyond Journey's End")}`
    const synonymSearch = `${ORIGIN}/buscar?q=${encodeURIComponent('Sousou no Frieren')}`
    const { fetchImpl, urls } = createMockFetch({
      [primarySearch]: '<div class="row"></div>',
      [synonymSearch]: `
        <a href="/anime/sousou-no-frieren">
          <h2>Frieren: Beyond Journey&#039;s End</h2>
        </a>
      `,
      [EPISODE_FRIEREN]: EPISODE_HTML,
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new MonosChinosProvider({ fetchImpl })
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
    const episode4 = `${ORIGIN}/ver/sousou-no-frieren-episodio-4`
    const { fetchImpl, urls } = createMockFetch({
      ...fullRoutes(),
      [episode4]: EPISODE_HTML,
    })
    const provider = new MonosChinosProvider({ fetchImpl })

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
    const result = await new MonosChinosProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('404 on episode returns empty', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
    })
    const result = await new MonosChinosProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('invalid or non-http data-player values with no iframe return empty', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH_FRIEREN]: SEARCH_HTML,
      [EPISODE_FRIEREN]: `
        <button data-player="${b64('not-a-url')}"></button>
        <button data-player="${b64('javascript:alert(1)')}"></button>
      `,
    })
    const result = await new MonosChinosProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('strips -sub-espanol suffix when resolving episode URLs', async () => {
    const ep1 = `${ORIGIN}/ver/sousou-no-frieren-episodio-1`
    const { fetchImpl, urls } = createMockFetch({
      [SEARCH_FRIEREN]: `
        <a href="${ORIGIN}/anime/sousou-no-frieren-sub-espanol">
          <h3>Sousou no Frieren</h3>
          <span>2023</span>
        </a>
      `,
      [ep1]: EPISODE_HTML,
      [YOURUPLOAD]: YOURUPLOAD_HTML,
    })
    const provider = new MonosChinosProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      title: 'Sousou no Frieren',
      episodeNumber: 1,
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe('https://vidcache.net/mc/video.mp4')
    expect(urls).toContain(ep1)
  })

  test('network failure returns empty and never throws', async () => {
    const fetchImpl = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch
    const result = await new MonosChinosProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('ranks ahead of every other video provider', () => {
    const others = [
      ALLANIME_PRIORITY,
      ANIMEAV1_PRIORITY,
      ANIMEFENIX_PRIORITY,
      ANIMEFLV_PRIORITY,
      ANIMEGRATIS_PRIORITY,
      ANIMEGRATIS_ES_PRIORITY,
      ANIMEKAI_PRIORITY,
      ANIMEONLINE_PRIORITY,
      ANIMEONLINE_ES_PRIORITY,
      ANIMEPAHE_PRIORITY,
      ANIYAN_PRIORITY,
      HENAOJARA_PRIORITY,
      HENAOJARA_ES_PRIORITY,
      JKANIME_PRIORITY,
      JUSTANIME_PRIORITY,
      LATANIME_PRIORITY,
      LATANIME_ES_PRIORITY,
      NINEANIME_PRIORITY,
      TATAKAI_PRIORITY,
      TIOANIME_PRIORITY,
    ]
    for (const priority of others) {
      expect(MONOSCHINOS_PRIORITY).toBeLessThan(priority)
    }
  })
})
