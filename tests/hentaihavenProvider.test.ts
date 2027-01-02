import { describe, expect, test } from 'bun:test'
import { HentaiHavenProvider } from '../src/libs/video-providers/hentaihaven-provider.js'

describe('HentaiHavenProvider', () => {
  test('makes zero network calls when isAdult is not true', async () => {
    let calls = 0
    const mockFetch = (async () => {
      calls++
      return new Response('', { status: 200 })
    }) as unknown as typeof fetch

    const provider = new HentaiHavenProvider({ fetchImpl: mockFetch })
    const resFalse = await provider.resolveEpisode({
      malId: 1,
      title: 'Overflow',
      episodeNumber: 1,
      isAdult: false,
    })
    const resUnset = await provider.resolveEpisode({
      malId: 1,
      title: 'Overflow',
      episodeNumber: 1,
    })

    expect(resFalse.sources).toEqual([])
    expect(resUnset.sources).toEqual([])
    expect(calls).toBe(0)
  })

  test('extracts direct playlist.m3u8 and ignores preview.mp4 when isAdult is true', async () => {
    const html = `
      <video src="https://coverlanyvd.org/storage/overflow/preview.mp4"></video>
      <script>
        window.__DATA__ = {"src":"https:\\/\\/octopusmanifest.org\\/abc-123\\/playlist.m3u8"};
      </script>
    `
    const mockFetch = (async (input: string | URL | Request) => {
      expect(String(input)).toBe(
        'https://hentaihaven.xxx/watch/overflow/episode-1/'
      )
      return new Response(html, { status: 200 })
    }) as unknown as typeof fetch

    const provider = new HentaiHavenProvider({ fetchImpl: mockFetch })
    const result = await provider.resolveEpisode({
      malId: 40746,
      title: 'Overflow',
      episodeNumber: 1,
      isAdult: true,
    })

    expect(result.sources.length).toBe(1)
    expect(result.sources[0]?.provider).toBe('hentaihaven')
    expect(result.sources[0]?.format).toBe('hls')
    expect(result.sources[0]?.src).toBe(
      'https://octopusmanifest.org/abc-123/playlist.m3u8'
    )
    expect(result.sources[0]?.audioLanguage).toBe('ja')
    expect(result.sources[0]?.hardsubLanguage).toBe('en')
  })
})
