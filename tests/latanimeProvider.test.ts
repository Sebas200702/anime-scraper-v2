import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  LATANIME_ES_PRIORITY,
  LATANIME_PRIORITY,
  LatanimeEsProvider,
  LatanimeProvider,
} from '../src/libs/video-providers/latanime-provider.js'

const ORIGIN = 'https://latanime.org'
const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/latanime/${name}`, import.meta.url), 'utf8')

const createMockFetch = (
  routes: Record<string, string | (() => Response)>
): { fetchImpl: typeof fetch; urls: string[] } => {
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
    if (handler === undefined) return new Response('nf', { status: 404 })
    if (typeof handler === 'function') return handler()
    return new Response(handler, { status: 200 })
  }) as typeof fetch
  return { fetchImpl, urls }
}

const SEARCH = `${ORIGIN}/buscar?q=Sousou+no+Frieren`
const happyRoutes = (): Record<string, string> => ({
  [SEARCH]: fixture('search-frieren.html'),
  [`${ORIGIN}/ver/sousou-no-frieren-episodio-3`]: fixture('episode-sub.html'),
  [`${ORIGIN}/ver/sousou-no-frieren-latino-episodio-3`]:
    fixture('episode-lat.html'),
  [`${ORIGIN}/ver/sousou-no-frieren-castellano-episodio-3`]:
    fixture('episode-cast.html'),
  'https://www.yourupload.com/embed/sub1': fixture('embed-sub1.html'),
  'https://www.yourupload.com/embed/lat1': fixture('embed-lat1.html'),
  'https://www.yourupload.com/embed/cast1': fixture('embed-cast1.html'),
})

const lookup = {
  anilistId: 154587,
  episodeNumber: 3,
  title: 'Sousou no Frieren',
}

describe('LatanimeProvider (LAT + SUB ES)', () => {
  test('resolves Latino dub and Spanish-subbed entries', async () => {
    const { fetchImpl } = createMockFetch(happyRoutes())
    const provider = new LatanimeProvider({ fetchImpl })
    expect(provider.id).toBe('latanime')
    const { sources, subtitles } = await provider.resolveEpisode(lookup)
    expect(subtitles).toEqual([])
    expect(sources).toHaveLength(2)
    const dub = sources.find((s) => s.audio === 'dub')
    const sub = sources.find((s) => s.audio === 'sub')
    expect(dub).toMatchObject({
      provider: 'latanime',
      serverName: 'Latanime (LAT)',
      format: 'mp4',
      src: 'https://cdn.example.com/lat1.mp4',
      priority: LATANIME_PRIORITY,
      audioLanguage: 'es-419',
      hardsubLanguage: null,
      headers: { Referer: 'https://yourupload.com' },
    })
    expect(sub).toMatchObject({
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
      serverName: 'Latanime (SUB ES)',
      src: 'https://cdn.example.com/sub1.mp4',
    })
  })

  test('never picks Castilian or Catalan entries', async () => {
    const { fetchImpl, urls } = createMockFetch(happyRoutes())
    await new LatanimeProvider({ fetchImpl }).resolveEpisode(lookup)
    expect(urls.some((u) => u.includes('castellano'))).toBe(false)
    expect(urls.some((u) => u.includes('catalan'))).toBe(false)
  })

  test('honors preferredAudio', async () => {
    const { fetchImpl } = createMockFetch(happyRoutes())
    const provider = new LatanimeProvider({ fetchImpl })
    const dubOnly = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['dub'],
    })
    expect(dubOnly.sources.map((s) => s.audio)).toEqual(['dub'])
    const subOnly = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['sub'],
    })
    expect(subOnly.sources.map((s) => s.audio)).toEqual(['sub'])
  })

  test('returns empty when no embed resolves', async () => {
    const routes = happyRoutes()
    routes['https://www.yourupload.com/embed/lat1'] = '<html></html>'
    const { fetchImpl } = createMockFetch(routes)
    const { sources } = await new LatanimeProvider({
      fetchImpl,
    }).resolveEpisode({ ...lookup, preferredAudio: ['dub'] })
    expect(sources).toEqual([])
  })

  test('caches the slug lookup by anilist id', async () => {
    const { fetchImpl, urls } = createMockFetch(happyRoutes())
    const provider = new LatanimeProvider({ fetchImpl })
    await provider.resolveEpisode(lookup)
    await provider.resolveEpisode({ ...lookup, episodeNumber: 3 })
    expect(urls.filter((u) => u === SEARCH)).toHaveLength(1)
  })

  test('returns empty on 404 search and network failure', async () => {
    const notFound = createMockFetch({})
    expect(
      (
        await new LatanimeProvider({
          fetchImpl: notFound.fetchImpl,
        }).resolveEpisode(lookup)
      ).sources
    ).toEqual([])
    const boom = (async () => {
      throw new Error('network')
    }) as unknown as typeof fetch
    const result = await new LatanimeProvider({
      fetchImpl: boom,
    }).resolveEpisode(lookup)
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('returns empty when the episode page is missing', async () => {
    const routes = { [SEARCH]: fixture('search-frieren.html') }
    const { fetchImpl } = createMockFetch(routes)
    const result = await new LatanimeProvider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result.sources).toEqual([])
  })

  test('returns empty for ambiguous entries', async () => {
    const { fetchImpl } = createMockFetch({
      [`${ORIGIN}/buscar?q=Foo`]: fixture('search-ambiguous.html'),
    })
    const result = await new LatanimeProvider({ fetchImpl }).resolveEpisode({
      episodeNumber: 1,
      title: 'Foo',
    })
    expect(result.sources).toEqual([])
  })
})

describe('LatanimeEsProvider (CAST)', () => {
  test('resolves only the Castilian dub entry', async () => {
    const { fetchImpl, urls } = createMockFetch(happyRoutes())
    const provider = new LatanimeEsProvider({ fetchImpl })
    expect(provider.id).toBe('latanime-es')
    const { sources } = await provider.resolveEpisode(lookup)
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({
      provider: 'latanime-es',
      audio: 'dub',
      serverName: 'Latanime (CAST)',
      src: 'https://cdn.example.com/cast1.mp4',
      priority: LATANIME_ES_PRIORITY,
      audioLanguage: 'es',
      hardsubLanguage: null,
    })
    expect(urls.some((u) => u.includes('latino'))).toBe(false)
    expect(urls.some((u) => u.includes('catalan'))).toBe(false)
  })

  test('is empty when preferredAudio excludes dub', async () => {
    const { fetchImpl } = createMockFetch(happyRoutes())
    const result = await new LatanimeEsProvider({ fetchImpl }).resolveEpisode({
      ...lookup,
      preferredAudio: ['sub'],
    })
    expect(result.sources).toEqual([])
  })
})
