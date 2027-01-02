import { describe, expect, test } from 'bun:test'
import { DocchiProvider } from '../src/libs/video-providers/docchi-provider.js'

const VOE_HTML = `
<script>
  var sources = { 'hls': 'https://cdn.example.com/master.m3u8' };
</script>
`

describe('DocchiProvider', () => {
  test('matches exact mal_id and resolves VOE embed to direct HLS (pl hardsub)', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/series/related/52991')) {
        return Response.json([
          { mal_id: 99999, slug: 'wrong-entry' },
          { mal_id: 52991, slug: 'sousou-no-frieren' },
        ])
      }
      if (url.endsWith('/episodes/find/sousou-no-frieren/1')) {
        return Response.json([
          {
            player: 'https://voe.sx/e/abc123',
            player_hosting: 'voesx',
          },
        ])
      }
      if (url === 'https://voe.sx/e/abc123') {
        return new Response(VOE_HTML, { status: 200 })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new DocchiProvider({ fetchImpl: mockFetch })
    const result = await provider.resolveEpisode({
      malId: 52991,
      title: 'Sousou no Frieren',
      episodeNumber: 1,
    })

    expect(result.sources.length).toBe(1)
    expect(result.sources[0]?.provider).toBe('docchi')
    expect(result.sources[0]?.audio).toBe('sub')
    expect(result.sources[0]?.audioLanguage).toBe('ja')
    expect(result.sources[0]?.hardsubLanguage).toBe('pl')
    expect(result.sources[0]?.format).toBe('hls')
    expect(result.sources[0]?.src).toBe('https://cdn.example.com/master.m3u8')
  })

  test('guards against non-array episode response and skips dub-only lookups', async () => {
    let called = 0
    const mockFetch = (async () => {
      called++
      return Response.json({ message: 'not found' })
    }) as unknown as typeof fetch

    const provider = new DocchiProvider({ fetchImpl: mockFetch })

    const dubResult = await provider.resolveEpisode({
      malId: 52991,
      title: 'Sousou no Frieren',
      episodeNumber: 1,
      preferredAudio: ['dub'],
    })
    expect(dubResult.sources).toEqual([])
    expect(called).toBe(0)

    const badResult = await provider.resolveEpisode({
      malId: 52991,
      title: 'Sousou no Frieren',
      episodeNumber: 1,
    })
    expect(badResult.sources).toEqual([])
  })
})
