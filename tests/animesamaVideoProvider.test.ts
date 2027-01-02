import { describe, expect, test } from 'bun:test'
import { AnimeSamaVideoProvider } from '../src/libs/video-providers/animesama-video-provider.js'

const SEARCH_HTML = `
<a href="https://anime-sama.tv/catalogue/frieren" class="asn-search-result">
  <h3 class="asn-search-result-title"><mark>Frieren</mark></h3>
</a>
`

const CATALOG_HTML = `
<script>
  panneauAnime("Saison 1", "saison1/vostfr");
  panneauAnime("Saison 1", "saison1/vf");
</script>
`

const makeSeasonHtml = (id: string, host: string) => `
<script>
  var epsJeton = "98.12345.abcdef";
  var epsMeta = {"${id}":["${host}"]};
  var eps1 = ["lien:${id}"];
</script>
`

const UQLOAD_EMBED_HTML = `
<script>
  var player = { sources: ["https://strm13.uqload.vc/hls2/master.m3u8?t=abc"] };
</script>
`

describe('AnimeSamaVideoProvider', () => {
  test('resolves VF dub (fr) and VOSTFR sub (ja/fr) directly to HLS', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/template-php/defaut/fetch.php')) {
        return new Response(SEARCH_HTML, { status: 200 })
      }
      if (url.endsWith('/catalogue/frieren/')) {
        return new Response(CATALOG_HTML, { status: 200 })
      }
      if (url.endsWith('/catalogue/frieren/saison1/vf/')) {
        return new Response(makeSeasonHtml('2516', 'uqload.vc'), { status: 200 })
      }
      if (url.endsWith('/catalogue/frieren/saison1/vostfr/')) {
        return new Response(makeSeasonHtml('3001', 'uqload.vc'), { status: 200 })
      }
      if (url.includes('/api/lien.php') && url.includes('l=2516')) {
        return Response.json({ u: 'https://uqload.vc/embed-vf1.html' })
      }
      if (url.includes('/api/lien.php') && url.includes('l=3001')) {
        return Response.json({ u: 'https://uqload.vc/embed-vo1.html' })
      }
      if (url.includes('uqload.vc/embed-')) {
        return new Response(UQLOAD_EMBED_HTML, { status: 200 })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new AnimeSamaVideoProvider({ fetchImpl: mockFetch })
    const result = await provider.resolveEpisode({
      malId: 52991,
      title: 'Frieren',
      synonyms: ['Sousou no Frieren'],
      episodeNumber: 1,
    })

    expect(result.sources.length).toBe(2)

    const vf = result.sources.find((s) => s.audio === 'dub')
    expect(vf).toBeDefined()
    expect(vf?.audioLanguage).toBe('fr')
    expect(vf?.hardsubLanguage).toBeNull()
    expect(vf?.format).toBe('hls')
    expect(vf?.src).toContain('.m3u8')

    const vostfr = result.sources.find((s) => s.audio === 'sub')
    expect(vostfr).toBeDefined()
    expect(vostfr?.audioLanguage).toBe('ja')
    expect(vostfr?.hardsubLanguage).toBe('fr')
    expect(vostfr?.format).toBe('hls')
    expect(vostfr?.src).toContain('.m3u8')
  })

  test('returns empty when no direct stream can be extracted', async () => {
    const mockFetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/template-php/defaut/fetch.php')) {
        return new Response(SEARCH_HTML, { status: 200 })
      }
      if (url.endsWith('/catalogue/frieren/')) {
        return new Response(CATALOG_HTML, { status: 200 })
      }
      if (url.includes('/saison1/')) {
        return new Response(makeSeasonHtml('999', 'unknownhost.invalid'), {
          status: 200,
        })
      }
      if (url.includes('/api/lien.php')) {
        return Response.json({ u: 'https://unknownhost.invalid/embed/123' })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new AnimeSamaVideoProvider({ fetchImpl: mockFetch })
    const result = await provider.resolveEpisode({
      malId: 52991,
      title: 'Frieren',
      episodeNumber: 1,
    })

    expect(result.sources).toEqual([])
  })
})
