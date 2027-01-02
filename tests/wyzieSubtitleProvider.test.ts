import { describe, expect, test } from 'bun:test'
import { WyzieSubtitleProvider } from '../src/libs/video-providers/wyzie-subtitle-provider.js'

describe('WyzieSubtitleProvider', () => {
  test('maps exact AniZip season/episode and prefers VTT per language', async () => {
    let requestedUrl = ''
    const mockFetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('api.ani.zip/mappings?mal_id=51009')) {
        return Response.json({
          mappings: { imdb_id: 'tt12343534', type: 'TV' },
          episodes: {
            '1': { seasonNumber: 2, episodeNumber: 1 },
          },
        })
      }
      if (url.includes('sub.wyzie.io/search')) {
        requestedUrl = url
        return Response.json([
          {
            url: 'https://subs.example.com/es.srt',
            language: 'spa',
            format: 'srt',
            display: 'Spanish',
          },
          {
            url: 'https://subs.example.com/es.vtt',
            language: 'spa',
            format: 'vtt',
            display: 'Spanish',
          },
          {
            url: 'https://subs.example.com/fr.vtt',
            language: 'fre',
            format: 'vtt',
            display: 'French',
          },
        ])
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new WyzieSubtitleProvider({
      apiKey: 'test-key',
      fetchImpl: mockFetch,
    })
    const tracks = await provider.resolveSubtitles({
      malId: 51009,
      episodeNumber: 1,
    })

    expect(requestedUrl).toContain('id=tt12343534')
    expect(requestedUrl).toContain('season=2')
    expect(requestedUrl).toContain('episode=1')
    expect(requestedUrl).toContain('key=test-key')

    const es = tracks.find((t) => t.language === 'es')
    expect(es?.src).toBe('https://subs.example.com/es.vtt')
    expect(es?.provider).toBe('wyzie')

    const fr = tracks.find((t) => t.language === 'fr')
    expect(fr?.src).toBe('https://subs.example.com/fr.vtt')
  })

  test('skips specials (seasonNumber 0) and maps MOVIE without season/episode', async () => {
    let movieUrl = ''
    let specialCalls = 0
    const mockFetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('mal_id=100')) {
        return Response.json({
          mappings: { imdb_id: 'tt0000100', type: 'TV' },
          episodes: { '1': { seasonNumber: 0, episodeNumber: 1 } },
        })
      }
      if (url.includes('mal_id=200')) {
        return Response.json({
          mappings: { imdb_id: 'tt0000200', type: 'MOVIE' },
          episodes: { '1': { seasonNumber: 1, episodeNumber: 1 } },
        })
      }
      if (url.includes('tt0000100')) {
        specialCalls++
        return Response.json([])
      }
      if (url.includes('tt0000200')) {
        movieUrl = url
        return Response.json([
          { url: 'https://subs.example.com/en.vtt', language: 'eng', format: 'vtt' },
        ])
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new WyzieSubtitleProvider({
      apiKey: 'test-key',
      fetchImpl: mockFetch,
    })

    const specialTracks = await provider.resolveSubtitles({
      malId: 100,
      episodeNumber: 1,
    })
    expect(specialTracks).toEqual([])
    expect(specialCalls).toBe(0)

    const movieTracks = await provider.resolveSubtitles({
      malId: 200,
      episodeNumber: 1,
    })
    expect(movieTracks.length).toBe(1)
    expect(movieUrl).not.toContain('season=')
    expect(movieUrl).not.toContain('episode=')
  })
})
