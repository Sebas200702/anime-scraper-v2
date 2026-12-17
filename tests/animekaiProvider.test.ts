import { describe, expect, it } from 'bun:test'
import {
  ANIMEKAI_PRIORITY,
  AnimeKaiProvider,
} from '../src/libs/video-providers/animekai-provider.js'

const SEARCH_HTML = `
<div class="aitem-wrapper">
  <div class="aitem">
    <a href="/watch/frieren-beyond-journeys-end-91a2" class="poster" title="Frieren: Beyond Journey&#39;s End">
      <img src="https://cdn.example/frieren.jpg" />
    </a>
    <a href="/watch/frieren-beyond-journeys-end-91a2" class="title" title="Frieren: Beyond Journey&#39;s End">Frieren: Beyond Journey&#39;s End</a>
  </div>
  <div class="aitem">
    <a href="/watch/frieren-season-2-zz99" class="title" title="Frieren: Beyond Journey&#39;s End Season 2">Frieren: Beyond Journey&#39;s End Season 2</a>
  </div>
</div>
`

const WATCH_HTML = `
<html>
  <body>
    <div class="rate-box" data-id="ani-7741"></div>
  </body>
</html>
`

const EPISODES_HTML = `
<ul class="range">
  <li><a num="1" token="ep-tok-1" href="#1">1</a></li>
  <li><a token="ep-tok-2" num="2" href="#2">2</a></li>
</ul>
`

const SERVERS_HTML = `
<div class="server-items" data-id="softsub">
  <span class="server" data-lid="lid-sub-1">MegaUp</span>
  <span class="server" data-lid="lid-sub-2">Server 2</span>
</div>
<div class="server-items" data-id="dub">
  <span class="server" data-lid="lid-dub-1">MegaUp</span>
</div>
`

const jsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const htmlResponse = (html: string, status = 200): Response =>
  new Response(html, {
    status,
    headers: { 'Content-Type': 'text/html' },
  })

describe('AnimeKaiProvider', () => {
  it('resolves sub and dub streams with subtitles via MegaUp media endpoint', async () => {
    const requestedUrls: string[] = []
    const embedRequests: Array<{ url: string; referer: string | null }> = []

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      requestedUrls.push(url)

      if (url.startsWith('https://animekai.to/browser?keyword=')) {
        return htmlResponse(SEARCH_HTML)
      }
      if (
        url === 'https://animekai.to/watch/frieren-beyond-journeys-end-91a2'
      ) {
        return htmlResponse(WATCH_HTML)
      }
      if (url === 'https://animekai.to/ajax/episodes/list?ani_id=ani-7741') {
        return jsonResponse({ result: EPISODES_HTML })
      }
      if (url === 'https://animekai.to/ajax/links/list?token=ep-tok-1') {
        return jsonResponse({ result: SERVERS_HTML })
      }
      if (url === 'https://animekai.to/ajax/links/view?id=lid-sub-1') {
        return jsonResponse({ result: 'https://megaup.cc/e/sub-media-1' })
      }
      if (url === 'https://animekai.to/ajax/links/view?id=lid-dub-1') {
        return jsonResponse({
          result: JSON.stringify({ url: 'https://megaup.cc/e/dub-media-1' }),
        })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const embedFetchImpl: typeof fetch = (async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      const url = String(input)
      const headers = new Headers(init?.headers)
      embedRequests.push({ url, referer: headers.get('referer') })

      if (url === 'https://megaup.cc/media/sub-media-1') {
        return jsonResponse({
          result: {
            sources: [
              { file: 'https://cdn.megaup.cc/sub/720p.mp4', label: '720p' },
              {
                file: 'https://cdn.megaup.cc/sub/master.m3u8',
                label: '1080p',
                type: 'hls',
              },
            ],
            tracks: [
              {
                file: 'https://cdn.megaup.cc/subs/en.vtt',
                label: 'English',
                kind: 'captions',
              },
              {
                file: 'https://cdn.megaup.cc/subs/es.ass',
                label: 'Spanish',
                kind: 'subtitles',
              },
              {
                file: 'https://cdn.megaup.cc/thumbs.vtt',
                label: 'Thumbnails',
                kind: 'thumbnails',
              },
            ],
          },
        })
      }
      if (url === 'https://megaup.cc/media/dub-media-1') {
        return jsonResponse({
          sources: [
            { file: 'https://cdn.megaup.cc/dub/ep1.mp4', label: '1080p' },
          ],
          tracks: [
            {
              file: 'https://cdn.megaup.cc/subs/en.vtt',
              label: 'English',
              kind: 'captions',
            },
          ],
        })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new AnimeKaiProvider({ fetchImpl, embedFetchImpl })
    expect(provider.id).toBe('animekai')

    const result = await provider.resolveEpisode({
      anilistId: 154587,
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 1,
    })

    expect(result.sources).toEqual([
      {
        provider: 'animekai',
        serverName: 'AnimeKai MegaUp (SUB)',
        audio: 'sub',
        format: 'hls',
        quality: '1080p',
        src: 'https://cdn.megaup.cc/sub/master.m3u8',
        headers: { Referer: 'https://megaup.cc/' },
        priority: ANIMEKAI_PRIORITY,
        audioLanguage: 'ja',
        hardsubLanguage: null,
      },
      {
        provider: 'animekai',
        serverName: 'AnimeKai MegaUp (DUB)',
        audio: 'dub',
        format: 'mp4',
        quality: '1080p',
        src: 'https://cdn.megaup.cc/dub/ep1.mp4',
        headers: { Referer: 'https://megaup.cc/' },
        priority: ANIMEKAI_PRIORITY,
        audioLanguage: 'en',
        hardsubLanguage: null,
      },
    ])

    expect(result.subtitles).toEqual([
      {
        provider: 'animekai',
        language: 'English',
        label: 'English',
        src: 'https://cdn.megaup.cc/subs/en.vtt',
      },
      {
        provider: 'animekai',
        language: 'Spanish',
        label: 'Spanish',
        src: 'https://cdn.megaup.cc/subs/es.ass',
      },
    ])

    expect(embedRequests).toEqual([
      {
        url: 'https://megaup.cc/media/sub-media-1',
        referer: 'https://megaup.cc/e/sub-media-1',
      },
      {
        url: 'https://megaup.cc/media/dub-media-1',
        referer: 'https://megaup.cc/e/dub-media-1',
      },
    ])
    expect(requestedUrls.some((u) => u.includes('lid-sub-2'))).toBe(false)
  })

  it('respects preferredAudio and falls back to the next server on failure', async () => {
    const requestedUrls: string[] = []

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      requestedUrls.push(url)

      if (url.startsWith('https://animekai.to/browser?keyword=')) {
        return htmlResponse(SEARCH_HTML)
      }
      if (
        url === 'https://animekai.to/watch/frieren-beyond-journeys-end-91a2'
      ) {
        return htmlResponse(WATCH_HTML)
      }
      if (url === 'https://animekai.to/ajax/episodes/list?ani_id=ani-7741') {
        return jsonResponse({ result: EPISODES_HTML })
      }
      if (url === 'https://animekai.to/ajax/links/list?token=ep-tok-2') {
        return jsonResponse({ result: SERVERS_HTML })
      }
      if (url === 'https://animekai.to/ajax/links/view?id=lid-sub-1') {
        return new Response('Server error', { status: 500 })
      }
      if (url === 'https://animekai.to/ajax/links/view?id=lid-sub-2') {
        return jsonResponse({
          result: {
            sources: [{ file: 'https://cdn.example/fallback/index.m3u8' }],
          },
        })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new AnimeKaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 2,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(result.sources[0]?.serverName).toBe('AnimeKai Server 2 (SUB)')
    expect(result.sources[0]?.src).toBe(
      'https://cdn.example/fallback/index.m3u8'
    )
    expect(requestedUrls.some((u) => u.includes('lid-dub-1'))).toBe(false)
  })

  it('caches watch slug and animeId across episode lookups', async () => {
    let searchCalls = 0
    let watchCalls = 0

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://animekai.to/browser?keyword=')) {
        searchCalls++
        return htmlResponse(SEARCH_HTML)
      }
      if (
        url === 'https://animekai.to/watch/frieren-beyond-journeys-end-91a2'
      ) {
        watchCalls++
        return htmlResponse(WATCH_HTML)
      }
      if (url === 'https://animekai.to/ajax/episodes/list?ani_id=ani-7741') {
        return jsonResponse({ result: EPISODES_HTML })
      }
      if (url.startsWith('https://animekai.to/ajax/links/list?token=')) {
        return jsonResponse({ result: SERVERS_HTML })
      }
      if (url === 'https://animekai.to/ajax/links/view?id=lid-sub-1') {
        return jsonResponse({ result: 'https://megaup.cc/e/cached-id' })
      }
      if (url === 'https://megaup.cc/media/cached-id') {
        return jsonResponse({
          result: {
            sources: [{ file: 'https://cdn.megaup.cc/stream.m3u8' }],
          },
        })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new AnimeKaiProvider({ fetchImpl })
    const ep1 = await provider.resolveEpisode({
      anilistId: 154587,
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })
    const ep2 = await provider.resolveEpisode({
      anilistId: 154587,
      title: "Frieren: Beyond Journey's End",
      episodeNumber: 2,
      preferredAudio: ['sub'],
    })

    expect(ep1.sources).toHaveLength(1)
    expect(ep2.sources).toHaveLength(1)
    expect(searchCalls).toBe(1)
    expect(watchCalls).toBe(1)
  })

  it('falls back to Latin synonym when primary title yields no match', async () => {
    const queries: string[] = []

    const fetchImpl: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input)
      if (url.startsWith('https://animekai.to/browser?keyword=')) {
        queries.push(decodeURIComponent(url.split('keyword=')[1] ?? ''))
        if (url.includes('Beyond')) return htmlResponse(SEARCH_HTML)
        return htmlResponse('<div class="empty"></div>')
      }
      if (
        url === 'https://animekai.to/watch/frieren-beyond-journeys-end-91a2'
      ) {
        return htmlResponse(WATCH_HTML)
      }
      if (url === 'https://animekai.to/ajax/episodes/list?ani_id=ani-7741') {
        return jsonResponse({ result: EPISODES_HTML })
      }
      if (url === 'https://animekai.to/ajax/links/list?token=ep-tok-1') {
        return jsonResponse({ result: SERVERS_HTML })
      }
      if (url === 'https://animekai.to/ajax/links/view?id=lid-sub-1') {
        return jsonResponse({ result: 'https://megaup.cc/e/syn-id' })
      }
      if (url === 'https://megaup.cc/media/syn-id') {
        return jsonResponse({
          result: {
            sources: [{ file: 'https://cdn.megaup.cc/syn.m3u8' }],
          },
        })
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const provider = new AnimeKaiProvider({ fetchImpl })
    const result = await provider.resolveEpisode({
      title: 'Sousou no Frieren',
      synonyms: ['葬送のフリーレン', "Frieren: Beyond Journey's End"],
      episodeNumber: 1,
      preferredAudio: ['sub'],
    })

    expect(result.sources).toHaveLength(1)
    expect(queries).toEqual([
      'Sousou no Frieren',
      "Frieren: Beyond Journey's End",
    ])
  })

  it('degrades to empty result on network errors, malformed JSON, and missing inputs without throwing', async () => {
    const throwingFetch: typeof fetch = (async () => {
      throw new Error('network down')
    }) as unknown as typeof fetch

    const provider = new AnimeKaiProvider({ fetchImpl: throwingFetch })
    expect(
      await provider.resolveEpisode({
        title: "Frieren: Beyond Journey's End",
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await provider.resolveEpisode({
        title: "Frieren: Beyond Journey's End",
        episodeNumber: 1,
        preferredAudio: [],
      })
    ).toEqual({ sources: [], subtitles: [] })

    expect(
      await provider.resolveEpisode({
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })

    const badJsonProvider = new AnimeKaiProvider({
      fetchImpl: (async (input: string | URL | Request) => {
        const url = String(input)
        if (url.includes('/browser')) return htmlResponse(SEARCH_HTML)
        if (url.includes('/watch/')) return htmlResponse(WATCH_HTML)
        return new Response('not-json{{{', { status: 200 })
      }) as unknown as typeof fetch,
    })

    expect(
      await badJsonProvider.resolveEpisode({
        title: "Frieren: Beyond Journey's End",
        episodeNumber: 1,
      })
    ).toEqual({ sources: [], subtitles: [] })
  })
})
