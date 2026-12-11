import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  ANIMEAV1_PRIORITY,
  AnimeAv1Provider,
} from '../src/libs/video-providers/animeav1-provider.js'

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/animeav1/${name}`, import.meta.url), 'utf8')

const ORIGIN = 'https://animeav1.com'
const SEARCH = `${ORIGIN}/catalogo?search=Sousou+no+Frieren`
const EPISODE = `${ORIGIN}/media/sousou-no-frieren/3`
const YOURUPLOAD = 'https://www.yourupload.com/embed/sub123'
const MP4UPLOAD = 'https://www.mp4upload.com/embed-dub456.html'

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
    if (handler === undefined) return new Response('nf', { status: 404 })
    if (typeof handler === 'function') return handler()
    return new Response(handler, { status: 200 })
  }) as typeof fetch
  return { fetchImpl, urls }
}

const fullRoutes = (): Record<string, string> => ({
  [SEARCH]: fixture('search-frieren.html'),
  [EPISODE]: fixture('episode-both.html'),
  [YOURUPLOAD]: fixture('embed-yourupload-sub.html'),
  [MP4UPLOAD]: fixture('embed-mp4upload-dub.html'),
})

const lookup = {
  anilistId: 154587,
  title: 'Sousou no Frieren',
  episodeNumber: 3,
}

describe('AnimeAv1Provider', () => {
  test('search -> slug -> embeds -> sources for SUB and DUB', async () => {
    const { fetchImpl } = createMockFetch(fullRoutes())
    const provider = new AnimeAv1Provider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)

    expect(result.sources).toHaveLength(2)
    const sub = result.sources.find((s) => s.audio === 'sub')
    const dub = result.sources.find((s) => s.audio === 'dub')
    expect(sub).toMatchObject({
      provider: 'animeav1',
      serverName: 'AnimeAV1 (SUB ES)',
      format: 'mp4',
      src: 'https://vidcache.net/sub/video.mp4',
      priority: ANIMEAV1_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(dub).toMatchObject({
      audioLanguage: 'es-419',
      hardsubLanguage: null,
      serverName: 'AnimeAV1 (LAT)',
      src: 'https://a4.mp4upload.com:183/d/dub/video.mp4',
    })
    expect(result.subtitles).toEqual([])
  })

  test('preferredAudio dub only returns dub and skips sub embeds', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new AnimeAv1Provider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['dub'],
    })
    expect(result.sources.map((s) => s.audio)).toEqual(['dub'])
    expect(urls).not.toContain(YOURUPLOAD)
  })

  test('preferredAudio sub only returns sub', async () => {
    const { fetchImpl } = createMockFetch(fullRoutes())
    const provider = new AnimeAv1Provider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['sub'],
    })
    expect(result.sources.map((s) => s.audio)).toEqual(['sub'])
  })

  test('accepts a direct m3u8 exposed by the page', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH]: fixture('search-frieren.html'),
      [EPISODE]: fixture('episode-direct.html'),
    })
    const provider = new AnimeAv1Provider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      audio: 'sub',
      format: 'hls',
      src: 'https://cdn.example.net/hls/ep1/master.m3u8',
      headers: { Referer: `${ORIGIN}/`, Origin: ORIGIN },
    })
  })

  test('returns empty when no embed resolves', async () => {
    const routes = fullRoutes()
    routes[YOURUPLOAD] = '<html>no video</html>'
    const { fetchImpl } = createMockFetch(routes)
    const result = await new AnimeAv1Provider({ fetchImpl }).resolveEpisode({
      ...lookup,
      preferredAudio: ['sub'],
    })
    expect(result.sources).toEqual([])
  })

  test('404 on search returns empty', async () => {
    const { fetchImpl } = createMockFetch({})
    const result = await new AnimeAv1Provider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('404 on episode returns empty', async () => {
    const { fetchImpl } = createMockFetch({
      [SEARCH]: fixture('search-frieren.html'),
    })
    const result = await new AnimeAv1Provider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result.sources).toEqual([])
  })

  test('network failure returns empty and never throws', async () => {
    const fetchImpl = (async () => {
      throw new Error('boom')
    }) as unknown as typeof fetch
    const result = await new AnimeAv1Provider({ fetchImpl }).resolveEpisode(
      lookup
    )
    expect(result).toEqual({ sources: [], subtitles: [] })
  })

  test('ambiguous title returns empty', async () => {
    const { fetchImpl, urls } = createMockFetch({
      [`${ORIGIN}/catalogo?search=Naruto`]: fixture('search-ambiguous.html'),
    })
    const result = await new AnimeAv1Provider({ fetchImpl }).resolveEpisode({
      title: 'Naruto',
      episodeNumber: 1,
    })
    expect(result.sources).toEqual([])
    expect(urls.some((u) => u.includes('/media/'))).toBe(false)
  })

  test('slug cache hit skips the second search', async () => {
    const { fetchImpl, urls } = createMockFetch(fullRoutes())
    const provider = new AnimeAv1Provider({ fetchImpl })
    await provider.resolveEpisode(lookup)
    await provider.resolveEpisode(lookup)
    expect(urls.filter((u) => u === SEARCH)).toHaveLength(1)
  })

  test('season 2 candidate is not picked for the base title', async () => {
    const { fetchImpl } = createMockFetch(fullRoutes())
    const slug = await new AnimeAv1Provider({ fetchImpl }).resolveSlug(
      { title: 'Sousou no Frieren', episodeNumber: 1 },
      'k'
    )
    expect(slug).toBe('sousou-no-frieren')
  })
})
