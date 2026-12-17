import { describe, expect, test } from 'bun:test'
import {
  ANIMEONLINE_ES_PRIORITY,
  ANIMEONLINE_PRIORITY,
  AnimeOnlineEsProvider,
  AnimeOnlineProvider,
  parseDooplayOptions,
  parseSearchCandidates,
} from '../src/libs/video-providers/animeonline-provider.js'

const ORIGIN = 'https://ww3.animeonline.ninja'
const SEARCH_URL = `${ORIGIN}/?s=Sousou%20no%20Frieren`
const EPISODE_URL = `${ORIGIN}/episodio/sousou-no-frieren-cap-3/`
const AJAX_URL = `${ORIGIN}/wp-admin/admin-ajax.php`

const SEARCH_HTML = `
<html><body>
  <div class="result-item">
    <article>
      <div class="details">
        <div class="title">
          <a href="${ORIGIN}/online/sousou-no-frieren/">Sousou no Frieren</a>
        </div>
        <div class="meta"><span class="year">2023</span></div>
      </div>
    </article>
  </div>
  <div class="result-item">
    <article>
      <div class="details">
        <div class="title">
          <a href="${ORIGIN}/online/sousou-no-frieren-ova/">Sousou no Frieren OVA</a>
        </div>
      </div>
    </article>
  </div>
</body></html>
`

const EPISODE_HTML = `
<html><body>
  <ul id="playeroptionsul">
    <li class="dooplay_player_option" data-type="tv" data-post="4201" data-nume="trailer">
      <span class="title">Trailer</span>
    </li>
    <li class="dooplay_player_option" data-post="4201" data-nume="1" data-type="tv">
      <span class="title">Subtitulado</span>
    </li>
    <li class="dooplay_player_option" data-nume="2" data-type="tv" data-post="4201">
      <span class="title">Audio Latino</span>
    </li>
    <li class="dooplay_player_option" data-type="tv" data-nume="3" data-post="4201" title="Español España">
      <span class="title">Castellano</span>
    </li>
  </ul>
</body></html>
`

const YOURUPLOAD_SUB_HTML = `
<html><body>
  <meta property="og:video" content="https://cdn.example.com/sub-frieren.mp4" />
</body></html>
`

const YOURUPLOAD_LAT_HTML = `
<html><body>
  <meta property="og:video" content="https://cdn.example.com/lat-frieren.mp4" />
</body></html>
`

const YOURUPLOAD_CAST_HTML = `
<html><body>
  <meta property="og:video" content="https://cdn.example.com/cast-frieren.mp4" />
</body></html>
`

interface RecordedRequest {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  readonly body: string | null
}

const normalizeHeaders = (
  headers?: RequestInit['headers']
): Record<string, string> => {
  if (!headers) return {}
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (typeof v === 'string') out[k] = v
    else if (Array.isArray(v)) out[k] = v.join(', ')
  }
  return out
}

const createMockFetch = (
  handler: (req: RecordedRequest) => Response | Promise<Response>
): { fetchImpl: typeof fetch; requests: RecordedRequest[] } => {
  const requests: RecordedRequest[] = []
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    const req: RecordedRequest = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: normalizeHeaders(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    }
    requests.push(req)
    return await handler(req)
  }) as typeof fetch
  return { fetchImpl, requests }
}

const happyHandler = (req: RecordedRequest): Response => {
  if (req.url === SEARCH_URL) return new Response(SEARCH_HTML, { status: 200 })
  if (req.url === EPISODE_URL) {
    return new Response(EPISODE_HTML, { status: 200 })
  }
  if (req.url === AJAX_URL && req.method === 'POST') {
    const params = new URLSearchParams(req.body ?? '')
    const nume = params.get('nume')
    if (nume === '1') {
      return new Response(
        JSON.stringify({ embed_url: 'https://www.yourupload.com/embed/sub1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (nume === '2') {
      return new Response(
        JSON.stringify({ embed_url: 'https://www.yourupload.com/embed/lat1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (nume === '3') {
      return new Response(
        '<div class="pframe"><iframe src="https://www.yourupload.com/embed/cast1"></iframe></div>',
        { status: 200 }
      )
    }
  }
  if (req.url === 'https://www.yourupload.com/embed/sub1') {
    return new Response(YOURUPLOAD_SUB_HTML, { status: 200 })
  }
  if (req.url === 'https://www.yourupload.com/embed/lat1') {
    return new Response(YOURUPLOAD_LAT_HTML, { status: 200 })
  }
  if (req.url === 'https://www.yourupload.com/embed/cast1') {
    return new Response(YOURUPLOAD_CAST_HTML, { status: 200 })
  }
  return new Response('not found', { status: 404 })
}

const LOOKUP = {
  anilistId: 154587,
  episodeNumber: 3,
  title: 'Sousou no Frieren',
}

describe('parseSearchCandidates', () => {
  test('parses Dooplay article blocks and fallback result-item headings', () => {
    const fromArticle = parseSearchCandidates(SEARCH_HTML)
    expect(fromArticle).toEqual([
      { slug: 'sousou-no-frieren', title: 'Sousou no Frieren', year: 2023 },
      {
        slug: 'sousou-no-frieren-ova',
        title: 'Sousou no Frieren OVA',
        year: null,
      },
    ])

    const divOnlyHtml = `
      <div class="result-item">
        <h3><a href="${ORIGIN}/online/frieren-beyond/">Frieren &amp; Beyond</a></h3>
      </div>
      <div class="result-item">
        <h2><a href="${ORIGIN}/online/other-show/">Other Show</a></h2>
      </div>
    `
    expect(parseSearchCandidates(divOnlyHtml)).toEqual([
      { slug: 'frieren-beyond', title: 'Frieren & Beyond', year: null },
      { slug: 'other-show', title: 'Other Show', year: null },
    ])
  })
})

describe('parseDooplayOptions', () => {
  test('parses options with attributes in any order and classifies tracks', () => {
    const options = parseDooplayOptions(EPISODE_HTML)
    expect(options).toEqual([
      { type: 'tv', post: '4201', nume: '1', track: 'sub' },
      { type: 'tv', post: '4201', nume: '2', track: 'lat' },
      { type: 'tv', post: '4201', nume: '3', track: 'cast' },
    ])
  })

  test('classifies cast, lat, and sub keywords including accents and defaults', () => {
    const html = `
      <li data-type="tv" data-post="1" data-nume="1">España</li>
      <li data-type="tv" data-post="1" data-nume="2">CAST HD</li>
      <li data-type="tv" data-post="1" data-nume="3">LAT</li>
      <li data-type="tv" data-post="1" data-nume="4">Japonés</li>
      <li data-type="tv" data-post="1" data-nume="5">Opción 5</li>
    `
    expect(parseDooplayOptions(html).map((o) => o.track)).toEqual([
      'cast',
      'cast',
      'lat',
      'sub',
      'sub',
    ])
  })
})

describe('AnimeOnlineProvider (SUB ES + LAT)', () => {
  test('resolves SUB ES and LAT via Dooplay admin-ajax POST and skips CAST', async () => {
    const { fetchImpl, requests } = createMockFetch(happyHandler)
    const provider = new AnimeOnlineProvider({ fetchImpl })
    expect(provider.id).toBe('animeonline')

    const result = await provider.resolveEpisode(LOOKUP)
    expect(result.subtitles).toEqual([])
    expect(result.sources).toHaveLength(2)

    const sub = result.sources.find((s) => s.audio === 'sub')
    const dub = result.sources.find((s) => s.audio === 'dub')

    expect(sub).toMatchObject({
      provider: 'animeonline',
      serverName: 'AnimeOnline (SUB ES)',
      audio: 'sub',
      format: 'mp4',
      src: 'https://cdn.example.com/sub-frieren.mp4',
      priority: ANIMEONLINE_PRIORITY,
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
    expect(dub).toMatchObject({
      provider: 'animeonline',
      serverName: 'AnimeOnline (LAT)',
      audio: 'dub',
      format: 'mp4',
      src: 'https://cdn.example.com/lat-frieren.mp4',
      priority: ANIMEONLINE_PRIORITY,
      audioLanguage: 'es-419',
      hardsubLanguage: null,
    })

    const ajaxRequests = requests.filter((r) => r.url === AJAX_URL)
    expect(ajaxRequests).toHaveLength(2)
    expect(ajaxRequests[0]).toMatchObject({
      method: 'POST',
      body: 'action=doo_player_ajax&post=4201&nume=1&type=tv',
    })
    expect(ajaxRequests[0]?.headers['Content-Type']).toBe(
      'application/x-www-form-urlencoded'
    )
    expect(ajaxRequests[0]?.headers.Referer).toBe(EPISODE_URL)
    expect(ajaxRequests.some((r) => r.body?.includes('nume=3'))).toBe(false)
  })

  test('honors preferredAudio filtering', async () => {
    const { fetchImpl } = createMockFetch(happyHandler)
    const provider = new AnimeOnlineProvider({ fetchImpl })

    const subOnly = await provider.resolveEpisode({
      ...LOOKUP,
      preferredAudio: ['sub'],
    })
    expect(subOnly.sources.map((s) => s.audio)).toEqual(['sub'])

    const dubOnly = await provider.resolveEpisode({
      ...LOOKUP,
      preferredAudio: ['dub'],
    })
    expect(dubOnly.sources.map((s) => s.audio)).toEqual(['dub'])
  })

  test('falls back across embeds when first embed fails to resolve', async () => {
    const episodeWithTwoSubs = `
      <li data-type="tv" data-post="99" data-nume="1">Sub 1</li>
      <li data-type="tv" data-post="99" data-nume="2">Sub 2</li>
    `
    const { fetchImpl } = createMockFetch((req) => {
      if (req.url === SEARCH_URL) {
        return new Response(SEARCH_HTML, { status: 200 })
      }
      if (req.url === EPISODE_URL) {
        return new Response(episodeWithTwoSubs, { status: 200 })
      }
      if (req.url === AJAX_URL) {
        const params = new URLSearchParams(req.body ?? '')
        if (params.get('nume') === '1') {
          return new Response(
            JSON.stringify({
              embed_url: 'https://www.yourupload.com/embed/broken',
            }),
            { status: 200 }
          )
        }
        return new Response(
          JSON.stringify({
            embed_url:
              '<iframe src="https://www.yourupload.com/embed/working"></iframe>',
          }),
          { status: 200 }
        )
      }
      if (req.url === 'https://www.yourupload.com/embed/broken') {
        return new Response('<html>no video</html>', { status: 200 })
      }
      if (req.url === 'https://www.yourupload.com/embed/working') {
        return new Response(YOURUPLOAD_SUB_HTML, { status: 200 })
      }
      return new Response('nf', { status: 404 })
    })

    const result = await new AnimeOnlineProvider({ fetchImpl }).resolveEpisode(
      LOOKUP
    )
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(
      'https://cdn.example.com/sub-frieren.mp4'
    )
  })

  test('falls back to direct iframe when episode has no Dooplay AJAX options', async () => {
    const directIframeHtml = `
      <html><body>
        <div class="player">
          <iframe src="https://www.yourupload.com/embed/sub1" allowfullscreen></iframe>
        </div>
      </body></html>
    `
    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.url === SEARCH_URL) {
        return new Response(SEARCH_HTML, { status: 200 })
      }
      if (req.url === EPISODE_URL) {
        return new Response(directIframeHtml, { status: 200 })
      }
      if (req.url === 'https://www.yourupload.com/embed/sub1') {
        return new Response(YOURUPLOAD_SUB_HTML, { status: 200 })
      }
      return new Response('nf', { status: 404 })
    })

    const result = await new AnimeOnlineProvider({ fetchImpl }).resolveEpisode(
      LOOKUP
    )
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      provider: 'animeonline',
      serverName: 'AnimeOnline (SUB ES)',
      audio: 'sub',
      src: 'https://cdn.example.com/sub-frieren.mp4',
    })
    expect(requests.some((r) => r.url === AJAX_URL)).toBe(false)
  })

  test('uses embedFetchImpl separately from fetchImpl', async () => {
    const siteMock = createMockFetch((req) => {
      if (req.url.startsWith('https://www.yourupload.com/')) {
        return new Response('should not hit site fetch', { status: 500 })
      }
      return happyHandler(req)
    })
    const embedMock = createMockFetch((req) => {
      if (req.url === 'https://www.yourupload.com/embed/sub1') {
        return new Response(YOURUPLOAD_SUB_HTML, { status: 200 })
      }
      return new Response('nf', { status: 404 })
    })

    const provider = new AnimeOnlineProvider({
      fetchImpl: siteMock.fetchImpl,
      embedFetchImpl: embedMock.fetchImpl,
    })
    const result = await provider.resolveEpisode({
      ...LOOKUP,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.src).toBe(
      'https://cdn.example.com/sub-frieren.mp4'
    )
    expect(embedMock.requests.map((r) => r.url)).toEqual([
      'https://www.yourupload.com/embed/sub1',
    ])
    expect(
      siteMock.requests.some((r) => r.url.includes('yourupload.com'))
    ).toBe(false)
  })

  test('caches resolved slug by anilistId across episode lookups', async () => {
    const { fetchImpl, requests } = createMockFetch(happyHandler)
    const provider = new AnimeOnlineProvider({ fetchImpl })

    await provider.resolveEpisode({ ...LOOKUP, preferredAudio: ['sub'] })
    await provider.resolveEpisode({
      ...LOOKUP,
      episodeNumber: 3,
      preferredAudio: ['sub'],
    })

    expect(requests.filter((r) => r.url === SEARCH_URL)).toHaveLength(1)
  })

  test('falls back to up to two Latin synonyms when primary title misses', async () => {
    const { fetchImpl, requests } = createMockFetch((req) => {
      if (req.url === `${ORIGIN}/?s=Frieren%20Beyond`) {
        return new Response(SEARCH_HTML, { status: 200 })
      }
      return happyHandler(req)
    })

    const provider = new AnimeOnlineProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      episodeNumber: 3,
      title: 'Unknown Primary Title',
      synonyms: [
        '葬送のフリーレン',
        'Frieren Beyond',
        'Sousou no Frieren',
        'Third Ignored Synonym',
      ],
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(requests.some((r) => r.url.includes('%E8%91%AC'))).toBe(false)
    expect(requests.some((r) => r.url.includes('Third'))).toBe(false)
  })

  test('never throws and returns empty on network failures, 404s, or missing titles', async () => {
    const boom = (async () => {
      throw new Error('network failure')
    }) as unknown as typeof fetch

    const provider = new AnimeOnlineProvider({ fetchImpl: boom })
    expect(await provider.resolveEpisode(LOOKUP)).toEqual({
      sources: [],
      subtitles: [],
    })

    const notFound = createMockFetch(
      () => new Response('missing', { status: 404 })
    )
    expect(
      await new AnimeOnlineProvider({
        fetchImpl: notFound.fetchImpl,
      }).resolveEpisode(LOOKUP)
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await new AnimeOnlineProvider({
        fetchImpl: notFound.fetchImpl,
      }).resolveEpisode({ episodeNumber: 1 })
    ).toEqual({ sources: [], subtitles: [] })
  })
})

describe('AnimeOnlineEsProvider (CAST)', () => {
  test('resolves only CAST via HTML iframe AJAX response under animeonline-es', async () => {
    const { fetchImpl, requests } = createMockFetch(happyHandler)
    const provider = new AnimeOnlineEsProvider({ fetchImpl })
    expect(provider.id).toBe('animeonline-es')

    const result = await provider.resolveEpisode(LOOKUP)
    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]).toMatchObject({
      provider: 'animeonline-es',
      serverName: 'AnimeOnline (CAST)',
      audio: 'dub',
      format: 'mp4',
      src: 'https://cdn.example.com/cast-frieren.mp4',
      priority: ANIMEONLINE_ES_PRIORITY,
      audioLanguage: 'es',
      hardsubLanguage: null,
    })

    const ajaxRequests = requests.filter((r) => r.url === AJAX_URL)
    expect(ajaxRequests).toHaveLength(1)
    expect(ajaxRequests[0]?.body).toBe(
      'action=doo_player_ajax&post=4201&nume=3&type=tv'
    )
  })

  test('returns empty without network calls when preferredAudio excludes dub', async () => {
    const { fetchImpl, requests } = createMockFetch(happyHandler)
    const result = await new AnimeOnlineEsProvider({
      fetchImpl,
    }).resolveEpisode({
      ...LOOKUP,
      preferredAudio: ['sub'],
    })
    expect(result).toEqual({ sources: [], subtitles: [] })
    expect(requests).toHaveLength(0)
  })
})
