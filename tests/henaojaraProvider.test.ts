import { describe, expect, test } from 'bun:test'
import {
  HENAOJARA_ES_PRIORITY,
  HENAOJARA_PRIORITY,
  HenaojaraEsProvider,
  HenaojaraSubLatProvider,
} from '../src/libs/video-providers/henaojara-provider.js'

const ORIGIN = 'https://ww1.henaojara.net'
const fixture = (name: string): Promise<string> =>
  Bun.file(new URL(`./fixtures/henaojara/${name}`, import.meta.url)).text()

interface Recorded {
  readonly url: string
  readonly method: string
  readonly body: string
  readonly headers: Headers
}

type Route = string | (() => Response)

const createMockFetch = (routes: Record<string, Route>) => {
  const requests: Recorded[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = init?.method ?? 'GET'
    requests.push({
      url,
      method,
      body: typeof init?.body === 'string' ? init.body : '',
      headers: new Headers(init?.headers),
    })
    const handler = routes[`${method} ${url}`]
    if (handler === undefined) return new Response('nf', { status: 404 })
    return typeof handler === 'function' ? handler() : new Response(handler)
  }) as typeof fetch
  return { fetchImpl, requests }
}

const buildRoutes = async (
  searchFixture = 'search-frieren.html'
): Promise<Record<string, Route>> => ({
  [`GET ${ORIGIN}/animes?buscar=Sousou%20no%20Frieren`]:
    await fixture(searchFixture),
  [`GET ${ORIGIN}/ver/frieren-1`]: await fixture('episode-frieren.html'),
  [`GET ${ORIGIN}/ver/frieren-latino-1`]: await fixture(
    'episode-frieren-latino.html'
  ),
  [`GET ${ORIGIN}/ver/frieren-castellano-1`]: await fixture(
    'episode-frieren-castellano.html'
  ),
  [`POST ${ORIGIN}/hj`]: () => new Response(''),
  'GET https://www.yourupload.com/embed/SUB1': await fixture(
    'embed-yourupload.html'
  ),
  'GET https://www.yourupload.com/embed/LAT1': await fixture(
    'embed-yourupload.html'
  ),
  'GET https://www.mp4upload.com/embed-cast1.html': await fixture(
    'embed-mp4upload.html'
  ),
})

/** POST /hj answers by the data-encrypt token carried in the body. */
const withHj = async (routes: Record<string, Route>) => {
  const hj: Record<string, string> = {
    'tok-frieren': await fixture('hj-frieren.html'),
    'tok-frieren-latino': await fixture('hj-frieren-latino.html'),
    'tok-frieren-castellano': await fixture('hj-frieren-castellano.html'),
  }
  const requests: Recorded[] = []
  const { fetchImpl, requests: all } = createMockFetch(routes)
  const wrapped = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (init?.method === 'POST' && url === `${ORIGIN}/hj`) {
      const body = String(init.body)
      requests.push({
        url,
        method: 'POST',
        body,
        headers: new Headers(init.headers),
      })
      const token = new URLSearchParams(body).get('i') ?? ''
      const html = hj[token]
      return html === undefined
        ? new Response('nf', { status: 404 })
        : new Response(html)
    }
    return fetchImpl(input, init)
  }) as typeof fetch
  return { fetchImpl: wrapped, posts: requests, all }
}

const lookup = { title: 'Sousou no Frieren', episodeNumber: 1 }

describe('HenaojaraSubLatProvider', () => {
  test('returns SUB and LAT sources through POST /hj hex embeds', async () => {
    const { fetchImpl, posts } = await withHj(await buildRoutes())
    const provider = new HenaojaraSubLatProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(provider.id).toBe('henaojara')
    expect(result.sources.map((s) => [s.audio, s.serverName])).toEqual([
      ['sub', 'Henaojara (SUB ES)'],
      ['dub', 'Henaojara (LAT)'],
    ])
    expect(result.sources[0]).toMatchObject({
      provider: 'henaojara',
      format: 'mp4',
      src: 'https://vidcache.net:8161/a20260101/episode-1.mp4',
      priority: HENAOJARA_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(result.sources[1]).toMatchObject({
      audioLanguage: 'es-419',
      hardsubLanguage: null,
    })
    expect(result.sources[0]?.headers).toEqual({
      Referer: 'https://yourupload.com',
    })
    expect(posts).toHaveLength(2)
    expect(posts[0]?.body).toBe('acc=opt&i=tok-frieren')
    expect(posts[0]?.headers.get('x-requested-with')).toBe('XMLHttpRequest')
    expect(posts[0]?.headers.get('referer')).toBe(`${ORIGIN}/ver/frieren-1`)
  })

  test('preferredAudio dub only returns the LAT entry', async () => {
    const { fetchImpl } = await withHj(await buildRoutes())
    const result = await new HenaojaraSubLatProvider({
      fetchImpl,
    }).resolveEpisode({ ...lookup, preferredAudio: ['dub'] })
    expect(result.sources.map((s) => s.serverName)).toEqual(['Henaojara (LAT)'])
  })

  test('preferredAudio sub only returns the SUB entry', async () => {
    const { fetchImpl } = await withHj(await buildRoutes())
    const result = await new HenaojaraSubLatProvider({
      fetchImpl,
    }).resolveEpisode({ ...lookup, preferredAudio: ['sub'] })
    expect(result.sources.map((s) => s.audio)).toEqual(['sub'])
  })

  test('404 on search returns empty', async () => {
    const { fetchImpl } = await withHj({})
    const result = await new HenaojaraSubLatProvider({
      fetchImpl,
    }).resolveEpisode(lookup)
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('network failure returns empty without throwing', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('network down')
    }) as unknown as typeof fetch
    const result = await new HenaojaraSubLatProvider({
      fetchImpl,
    }).resolveEpisode(lookup)
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('ambiguous title returns empty', async () => {
    const routes = await buildRoutes('search-ambiguous.html')
    routes[`GET ${ORIGIN}/animes?buscar=Dup%20Show`] = await fixture(
      'search-ambiguous.html'
    )
    const { fetchImpl } = await withHj(routes)
    const result = await new HenaojaraSubLatProvider({
      fetchImpl,
    }).resolveEpisode({ title: 'Dup Show', episodeNumber: 1 })
    expect(result.sources).toEqual([])
  })

  test('caches slugs by anilist id across calls', async () => {
    const { fetchImpl, all } = await withHj(await buildRoutes())
    const provider = new HenaojaraSubLatProvider({ fetchImpl })
    await provider.resolveEpisode({ ...lookup, anilistId: 154587 })
    await provider.resolveEpisode({
      ...lookup,
      anilistId: 154587,
      episodeNumber: 1,
    })
    const searches = all.filter((r) => r.url.includes('/animes?buscar='))
    expect(searches).toHaveLength(1)
  })
})

describe('HenaojaraEsProvider', () => {
  test('returns the Castilian dub under henaojara-es', async () => {
    const { fetchImpl } = await withHj(await buildRoutes())
    const provider = new HenaojaraEsProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(provider.id).toBe('henaojara-es')
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      provider: 'henaojara-es',
      audio: 'dub',
      serverName: 'Henaojara (CAST)',
      format: 'mp4',
      priority: HENAOJARA_ES_PRIORITY,
      audioLanguage: 'es',
      hardsubLanguage: null,
    })
  })

  test('preferredAudio sub returns empty', async () => {
    const { fetchImpl, all } = await withHj(await buildRoutes())
    const result = await new HenaojaraEsProvider({
      fetchImpl,
    }).resolveEpisode({ ...lookup, preferredAudio: ['sub'] })
    expect(result.sources).toEqual([])
    expect(all).toHaveLength(0)
  })
})
