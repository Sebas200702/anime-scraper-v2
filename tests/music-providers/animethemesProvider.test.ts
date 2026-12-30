import { describe, expect, test } from 'bun:test'
import { AnimeThemesMusicProvider } from '../../src/libs/music-providers/animethemes-provider.js'
import { graphqlAnime, json, lookup, restAnime } from './fixtures.js'

const makeFetch = (handler: (url: string, init?: RequestInit) => Response) => {
  const calls: Array<{ url: string; method: string; body: string }> = []
  const fetchFn = (async (
    input: string | URL | Request,
    init?: RequestInit
  ) => {
    const url = String(input)
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: String(init?.body ?? ''),
    })
    return handler(url, init)
  }) as typeof fetch
  return { fetchFn, calls }
}

describe('AnimeThemesMusicProvider', () => {
  test('matches the theme by type and normalized title via REST', async () => {
    const { fetchFn, calls } = makeFetch(() =>
      json(
        restAnime([
          {
            id: 1,
            type: 'OP',
            sequence: null,
            title: 'TANK！',
            entryId: 10,
            videoId: 100,
          },
          {
            id: 2,
            type: 'ED',
            sequence: null,
            title: 'Tank!',
            entryId: 20,
            videoId: 200,
          },
        ])
      )
    )
    const provider = new AnimeThemesMusicProvider({ fetch: fetchFn })
    const sources = await provider.resolveMusic(lookup())

    expect(provider.id).toBe('animethemes')
    expect(sources).toEqual([
      {
        provider: 'animethemes',
        kind: 'full',
        audioUrl: 'https://a.animethemes.moe/Bebop-OP.ogg',
        videoUrl: 'https://v.animethemes.moe/Bebop-OP.webm',
        resolution: '1080',
        songId: 100,
        versionId: 10,
        version: 1,
      },
    ])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toContain('api.animethemes.moe/anime')
    expect(calls[0]?.url).toContain('filter[external_id]=1')
  })

  test('rejects a sequence-only match when the titles disagree', async () => {
    const { fetchFn } = makeFetch(() =>
      json(
        restAnime([
          {
            id: 1,
            type: 'OP',
            sequence: 1,
            title: 'Another Song',
            entryId: 10,
            videoId: 100,
          },
        ])
      )
    )
    const provider = new AnimeThemesMusicProvider({ fetch: fetchFn })
    expect(await provider.resolveMusic(lookup({ sequence: 1 }))).toEqual([])
  })

  test('uses the sequence only to pick between themes whose titles agree', async () => {
    const { fetchFn } = makeFetch(() =>
      json(
        restAnime([
          {
            id: 1,
            type: 'OP',
            sequence: 1,
            title: 'Tank!',
            entryId: 10,
            videoId: 100,
          },
          {
            id: 2,
            type: 'OP',
            sequence: 2,
            title: 'Tank!',
            entryId: 20,
            videoId: 200,
          },
        ])
      )
    )
    const provider = new AnimeThemesMusicProvider({ fetch: fetchFn })
    const sources = await provider.resolveMusic(lookup({ sequence: 2 }))
    expect(sources.map((s) => s.songId)).toEqual([200])
  })

  test('falls back to GraphQL when REST answers 503', async () => {
    const { fetchFn, calls } = makeFetch((url) =>
      url.includes('graphql')
        ? json(
            graphqlAnime([
              {
                id: 1,
                type: 'OP',
                sequence: null,
                title: 'Tank!',
                entryId: 10,
                videoId: 100,
              },
            ])
          )
        : new Response('origin down', { status: 503 })
    )
    const provider = new AnimeThemesMusicProvider({ fetch: fetchFn })
    const sources = await provider.resolveMusic(lookup())

    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST'])
    expect(calls[1]?.url).toContain('graphql.animethemes.moe')
    expect(calls[1]?.body).toContain('filterAnimeByExternalSite')
    expect(calls[1]?.body).toContain('themes {')
    expect(calls[1]?.body).not.toContain('animethemes')
    expect(sources).toEqual([
      {
        provider: 'animethemes',
        kind: 'full',
        audioUrl: 'https://a.animethemes.moe/Bebop-OP.ogg',
        videoUrl: 'https://v.animethemes.moe/Bebop-OP.webm',
        resolution: '720',
        songId: 100,
        versionId: 10,
        version: 1,
      },
    ])
  })

  test('returns [] when AnimeThemes has no entry for the anime', async () => {
    const { fetchFn } = makeFetch(() => json({ anime: [] }))
    const provider = new AnimeThemesMusicProvider({ fetch: fetchFn })
    expect(await provider.resolveMusic(lookup())).toEqual([])
  })

  test('throws when both REST and GraphQL are down', async () => {
    const { fetchFn } = makeFetch(() => new Response('x', { status: 503 }))
    const provider = new AnimeThemesMusicProvider({ fetch: fetchFn })
    await expect(provider.resolveMusic(lookup())).rejects.toThrow()
  })
})
