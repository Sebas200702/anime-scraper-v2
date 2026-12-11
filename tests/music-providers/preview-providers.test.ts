import { describe, expect, test } from 'bun:test'
import { DeezerPreviewProvider } from '../../src/libs/music-providers/deezer-preview-provider.js'
import { ItunesPreviewProvider } from '../../src/libs/music-providers/itunes-preview-provider.js'
import { fakeFetch, json } from './fake-fetch.js'
import { lookup } from './fixtures.js'

const itunesPayload = {
  resultCount: 3,
  results: [
    {
      kind: 'song',
      trackName: 'Gurenge',
      artistName: 'LiSA',
      previewUrl: 'https://audio.itunes/gurenge.m4a',
    },
    {
      kind: 'song',
      trackName: 'Tank!',
      artistName: 'SEATBELTS',
      previewUrl: 'https://audio.itunes/tank.m4a',
      artworkUrl100: 'https://img.itunes/tank100.jpg',
      trackTimeMillis: 210000,
    },
    { kind: 'song', trackName: 'Tank!', artistName: 'X' },
  ],
}

const deezerPayload = {
  data: [
    {
      title: 'Tank! (Remastered)',
      preview: 'https://cdn.deezer/tank.mp3',
      artist: { name: 'Seatbelts' },
      album: { cover_medium: 'https://img.deezer/tank.jpg' },
      duration: 210,
    },
    {
      title: 'Other',
      preview: 'https://cdn.deezer/o.mp3',
      artist: { name: 'Z' },
    },
  ],
}

describe('ItunesPreviewProvider', () => {
  test('picks the best title match that has a preview url', async () => {
    const f = fakeFetch([
      ['itunes.apple.com/search', () => json(itunesPayload)],
    ])
    const out = await new ItunesPreviewProvider({
      fetch: f.fetch,
    }).resolvePreview(lookup())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      provider: 'itunes',
      previewUrl: 'https://audio.itunes/tank.m4a',
      trackName: 'Tank!',
      artistName: 'SEATBELTS',
      artworkUrl: 'https://img.itunes/tank100.jpg',
      matchScore: 1,
    })
    const url = new URL(f.calls[0]?.url ?? '')
    expect(url.searchParams.get('entity')).toBe('song')
    expect(url.searchParams.get('term')).toContain('Tank!')
  })

  test('empty when nothing reaches the 0.6 threshold', async () => {
    const f = fakeFetch([
      ['itunes.apple.com', () => json({ results: [itunesPayload.results[0]] })],
    ])
    expect(
      await new ItunesPreviewProvider({ fetch: f.fetch }).resolvePreview(
        lookup()
      )
    ).toEqual([])
  })

  test('throws on a non-2xx answer', async () => {
    const f = fakeFetch([['itunes.apple.com', () => json({}, 503)]])
    await expect(
      new ItunesPreviewProvider({ fetch: f.fetch }).resolvePreview(lookup())
    ).rejects.toThrow()
  })
})

describe('DeezerPreviewProvider', () => {
  test('maps the best match', async () => {
    const f = fakeFetch([['api.deezer.com/search', () => json(deezerPayload)]])
    const out = await new DeezerPreviewProvider({
      fetch: f.fetch,
    }).resolvePreview(lookup())
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({
      provider: 'deezer',
      previewUrl: 'https://cdn.deezer/tank.mp3',
      artistName: 'Seatbelts',
      artworkUrl: 'https://img.deezer/tank.jpg',
      durationMs: 210000,
    })
  })

  test('an error envelope with HTTP 200 yields nothing', async () => {
    const f = fakeFetch([
      ['api.deezer.com', () => json({ error: { type: 'Exception', code: 4 } })],
    ])
    expect(
      await new DeezerPreviewProvider({ fetch: f.fetch }).resolvePreview(
        lookup()
      )
    ).toEqual([])
  })
})
