import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AnimeGratisEsProvider,
  AnimeGratisProvider,
  parseEpisodeEmbeds,
} from '../src/libs/video-providers/animegratis-provider.js'

const fixture = (name: string): string =>
  readFileSync(join(import.meta.dir, 'fixtures/animegratis', name), 'utf8')

const ORIGIN = 'https://animegratis.net'
const SEARCH = `${ORIGIN}/api/animes/directory?q=Sousou%20no%20Frieren`
const EPISODE = `${ORIGIN}/anime/sousou-no-frieren/episodio-3`

const createMockFetch = (routes: Record<string, string | (() => Response)>) => {
  const requests: string[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    _init?: RequestInit
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString()
    requests.push(url)
    const handler = routes[url]
    if (handler === undefined) return new Response('nope', { status: 404 })
    if (typeof handler === 'function') return handler()
    return new Response(handler, { status: 200 })
  }) as typeof fetch
  return { fetchImpl, requests }
}

const embedRoutes = (): Record<string, string> => ({
  'https://www.yourupload.com/embed/ja1': fixture('embed-yourupload-ja.html'),
  'https://www.mp4upload.com/embed-lat1.html': fixture(
    'embed-mp4upload-lat.html'
  ),
  'https://uqload.is/embed-cast1.html': fixture('embed-uqload-cast.html'),
})

const baseRoutes = (episode = 'episode-groups.html') => ({
  [SEARCH]: fixture('directory-frieren.json'),
  [EPISODE]: fixture(episode),
  ...embedRoutes(),
})

const LOOKUP = {
  anilistId: 154587,
  title: 'Sousou no Frieren',
  episodeNumber: 3,
}

describe('parseEpisodeEmbeds', () => {
  test('reads language groups from the JSON blob and the button markup', () => {
    const json = parseEpisodeEmbeds(fixture('episode-groups.html'))
    const buttons = parseEpisodeEmbeds(fixture('episode-buttons.html'))
    expect([...json.keys()].sort()).toEqual(['cast', 'ja', 'lat'])
    expect(json.get('lat')).toHaveLength(2)
    expect(buttons.get('ja')).toEqual(['https://www.yourupload.com/embed/ja1'])
    expect(buttons.get('cast')).toEqual(['https://uqload.is/embed-cast1.html'])
  })
})

describe('AnimeGratisProvider', () => {
  test('resolves ja as sub and lat as dub, skipping unresolvable embeds', async () => {
    const { fetchImpl } = createMockFetch(baseRoutes())
    const provider = new AnimeGratisProvider({ fetchImpl })
    const result = await provider.resolveEpisode(LOOKUP)
    expect(result.sources).toHaveLength(2)
    const sub = result.sources.find((s) => s.audio === 'sub')
    const dub = result.sources.find((s) => s.audio === 'dub')
    expect(sub).toMatchObject({
      provider: 'animegratis',
      serverName: 'AnimeGratis (SUB ES)',
      format: 'mp4',
      src: 'https://vidcache.example/ja1.mp4',
      priority: 28,
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(dub).toMatchObject({
      audioLanguage: 'es-419',
      hardsubLanguage: null,
      provider: 'animegratis',
      serverName: 'AnimeGratis (LAT)',
      src: 'https://a4.mp4upload.example/lat1.mp4',
    })
    expect(result.sources.every((s) => !s.src.includes('animegratis'))).toBe(
      true
    )
  })

  test('works with the server-btn markup form', async () => {
    const { fetchImpl } = createMockFetch(baseRoutes('episode-buttons.html'))
    const result = await new AnimeGratisProvider({ fetchImpl }).resolveEpisode(
      LOOKUP
    )
    expect(result.sources.map((s) => s.audio).sort()).toEqual(['dub', 'sub'])
  })

  test('never returns the CAST track', async () => {
    const { fetchImpl, requests } = createMockFetch(baseRoutes())
    await new AnimeGratisProvider({ fetchImpl }).resolveEpisode(LOOKUP)
    expect(requests).not.toContain('https://uqload.is/embed-cast1.html')
  })

  test('preferredAudio limits the tracks fetched', async () => {
    const { fetchImpl } = createMockFetch(baseRoutes())
    const provider = new AnimeGratisProvider({ fetchImpl })
    const dubOnly = await provider.resolveEpisode({
      ...LOOKUP,
      preferredAudio: ['dub'],
    })
    expect(dubOnly.sources.map((s) => s.audio)).toEqual(['dub'])
    const subOnly = await provider.resolveEpisode({
      ...LOOKUP,
      preferredAudio: ['sub'],
    })
    expect(subOnly.sources.map((s) => s.audio)).toEqual(['sub'])
  })

  test('network failure and 404 give an empty result', async () => {
    const failing = (async () => {
      throw new Error('boom')
    }) as unknown as typeof fetch
    expect(
      await new AnimeGratisProvider({ fetchImpl: failing }).resolveEpisode(
        LOOKUP
      )
    ).toEqual({ sources: [], subtitles: [] })

    const routes: Record<string, string> = baseRoutes()
    delete routes[EPISODE]
    const { fetchImpl } = createMockFetch(routes)
    expect(
      (await new AnimeGratisProvider({ fetchImpl }).resolveEpisode(LOOKUP))
        .sources
    ).toEqual([])
  })

  test('ambiguous title gives an empty result without fetching the episode', async () => {
    const { fetchImpl, requests } = createMockFetch({
      ...baseRoutes(),
      [SEARCH]: fixture('directory-ambiguous.json'),
    })
    const result = await new AnimeGratisProvider({ fetchImpl }).resolveEpisode(
      LOOKUP
    )
    expect(result.sources).toEqual([])
    expect(requests.some((url) => url.includes('/anime/'))).toBe(false)
  })

  test('caches the slug per anilist id', async () => {
    const { fetchImpl, requests } = createMockFetch(baseRoutes())
    const provider = new AnimeGratisProvider({ fetchImpl })
    await provider.resolveEpisode(LOOKUP)
    await provider.resolveEpisode({ ...LOOKUP, episodeNumber: 3 })
    expect(
      requests.filter((url) => url.includes('/api/animes/directory'))
    ).toHaveLength(1)
  })
})

describe('AnimeGratisEsProvider', () => {
  test('resolves the cast group as dub under animegratis-es', async () => {
    const { fetchImpl } = createMockFetch(baseRoutes())
    const provider = new AnimeGratisEsProvider({ fetchImpl })
    expect(provider.id).toBe('animegratis-es')
    const result = await provider.resolveEpisode(LOOKUP)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      provider: 'animegratis-es',
      serverName: 'AnimeGratis (CAST)',
      audio: 'dub',
      src: 'https://m1.uqload.example/cast1.mp4',
      priority: 29,
      audioLanguage: 'es',
      hardsubLanguage: null,
    })
  })

  test('preferredAudio sub gives empty', async () => {
    const { fetchImpl } = createMockFetch(baseRoutes())
    const result = await new AnimeGratisEsProvider({
      fetchImpl,
    }).resolveEpisode({ ...LOOKUP, preferredAudio: ['sub'] })
    expect(result.sources).toEqual([])
  })
})
