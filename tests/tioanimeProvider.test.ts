import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  TIOANIME_PRIORITY,
  TioAnimeProvider,
} from '../src/libs/video-providers/tioanime-provider.js'

const ORIGIN = 'https://tioanime.com'
const fixture = (name: string): string =>
  readFileSync(join(import.meta.dir, 'fixtures', 'tioanime', name), 'utf8')

const searchUrl = (query: string): string => {
  const url = new URL(`${ORIGIN}/directorio`)
  url.searchParams.set('q', query)
  url.searchParams.set('year', `1950,${new Date().getFullYear() + 1}`)
  url.searchParams.set('status', '2')
  url.searchParams.set('sort', 'recent')
  return url.href
}

const createMockFetch = (routes: Record<string, string>) => {
  const requests: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    requests.push(url)
    const body = routes[url]
    if (body === undefined) return new Response('nf', { status: 404 })
    return new Response(body, { status: 200 })
  }) as typeof fetch
  return { fetchImpl, requests }
}

const FRIEREN_ROUTES = {
  [searchUrl('Sousou no Frieren')]: fixture('search-frieren.html'),
  [`${ORIGIN}/ver/sousou-no-frieren-1`]: fixture('episode-1.html'),
  'https://www.yourupload.com/embed/xyz789': fixture('yourupload.html'),
}

const lookup = {
  anilistId: 154587,
  episodeNumber: 1,
  title: 'Sousou no Frieren',
}

describe('TioAnimeProvider', () => {
  test('search -> slug -> episode -> embeds -> first resolvable source', async () => {
    const { fetchImpl } = createMockFetch(FRIEREN_ROUTES)
    const provider = new TioAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode(lookup)
    expect(result.sources).toEqual([
      {
        provider: 'tioanime',
        serverName: 'TioAnime (SUB ES)',
        audio: 'sub',
        format: 'mp4',
        quality: null,
        src: 'https://vidcache.net:8161/a20260101/frieren-1.mp4',
        headers: { Referer: 'https://yourupload.com' },
        priority: TIOANIME_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: 'es',
      },
    ])
    expect(result.subtitles).toEqual([])
  })

  test('preferredAudio without sub returns empty and makes no request', async () => {
    const { fetchImpl, requests } = createMockFetch(FRIEREN_ROUTES)
    const provider = new TioAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['dub'],
    })
    expect(result.sources).toEqual([])
    expect(requests).toEqual([])
  })

  test('preferredAudio with sub still resolves', async () => {
    const { fetchImpl } = createMockFetch(FRIEREN_ROUTES)
    const provider = new TioAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      ...lookup,
      preferredAudio: ['sub', 'dub'],
    })
    expect(result.sources).toHaveLength(1)
  })

  test('404 on search returns empty', async () => {
    const { fetchImpl } = createMockFetch({})
    const provider = new TioAnimeProvider({ fetchImpl })
    expect((await provider.resolveEpisode(lookup)).sources).toEqual([])
  })

  test('network failure returns empty without throwing', async () => {
    const fetchImpl = (async () => {
      throw new Error('boom')
    }) as unknown as typeof fetch
    const provider = new TioAnimeProvider({ fetchImpl })
    expect((await provider.resolveEpisode(lookup)).sources).toEqual([])
  })

  test('episode 404 returns empty', async () => {
    const { fetchImpl } = createMockFetch({
      [searchUrl('Sousou no Frieren')]: fixture('search-frieren.html'),
    })
    const provider = new TioAnimeProvider({ fetchImpl })
    expect((await provider.resolveEpisode(lookup)).sources).toEqual([])
  })

  test('no resolvable embed returns empty', async () => {
    const { fetchImpl } = createMockFetch({
      [searchUrl('Sousou no Frieren')]: fixture('search-frieren.html'),
      [`${ORIGIN}/ver/sousou-no-frieren-1`]: fixture('episode-no-videos.html'),
    })
    const provider = new TioAnimeProvider({ fetchImpl })
    expect((await provider.resolveEpisode(lookup)).sources).toEqual([])
  })

  test('ambiguous title returns empty and never opens an episode page', async () => {
    const { fetchImpl, requests } = createMockFetch({
      [searchUrl('Bleach')]: fixture('search-ambiguous.html'),
    })
    const provider = new TioAnimeProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      episodeNumber: 1,
      title: 'Bleach',
    })
    expect(result.sources).toEqual([])
    expect(requests.some((url) => url.includes('/ver/'))).toBe(false)
  })

  test('slug cache: second episode skips the search request', async () => {
    const { fetchImpl, requests } = createMockFetch({
      ...FRIEREN_ROUTES,
      [`${ORIGIN}/ver/sousou-no-frieren-2`]: fixture('episode-1.html'),
    })
    const provider = new TioAnimeProvider({ fetchImpl })
    await provider.resolveEpisode(lookup)
    await provider.resolveEpisode({ ...lookup, episodeNumber: 2 })
    expect(requests.filter((url) => url.includes('/directorio'))).toHaveLength(
      1
    )
  })
})
