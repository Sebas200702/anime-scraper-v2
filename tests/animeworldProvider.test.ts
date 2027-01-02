import { describe, expect, test } from 'bun:test'
import { AnimeWorldProvider } from '../src/libs/video-providers/animeworld-provider.js'

const makeFetch = (routes: Record<string, () => Response>) => {
  const calls: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString()
    calls.push(url)
    return routes[url]?.() ?? new Response('Not Found', { status: 404 })
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('AnimeWorldProvider (it dub + sub)', () => {
  test('splits ITA dub and SUB ITA candidates and resolves direct MP4 URLs', async () => {
    const { fetchImpl } = makeFetch({
      'https://aw.test/search?keyword=Sousou%20no%20Frieren': () =>
        new Response(
          `<a href="/play/sousou-no-frieren.kbcPv" class="name">Sousou no Frieren</a>
           <a href="/play/sousou-no-frieren-ita.v26Gn" class="name">Sousou no Frieren (ITA)</a>`,
          { status: 200 }
        ),
      'https://aw.test/play/sousou-no-frieren-ita.v26Gn': () =>
        new Response(
          '<a data-id="ZJeohq" data-episode-num="1" href="/play/x">1</a>',
          { status: 200 }
        ),
      'https://aw.test/play/sousou-no-frieren.kbcPv': () =>
        new Response(
          '<a data-id="SubId1" data-episode-num="1" href="/play/y">1</a>',
          { status: 200 }
        ),
      'https://aw.test/api/episode/info?id=ZJeohq': () =>
        new Response(
          JSON.stringify({
            grabber: 'https://srv.test/Frieren_Ep_01_ITA.mp4',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
      'https://aw.test/api/episode/info?id=SubId1': () =>
        new Response(
          JSON.stringify({
            grabber: 'https://srv.test/Frieren_Ep_01_SUB.mp4',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    })

    const provider = new AnimeWorldProvider({
      origin: 'https://aw.test',
      fetchImpl,
    })

    const res = await provider.resolveEpisode({
      malId: 52991,
      episodeNumber: 1,
      title: 'Sousou no Frieren',
    })
    expect(res.sources).toEqual([
      {
        provider: 'animeworld',
        serverName: 'AnimeWorld (ITA)',
        audio: 'dub',
        format: 'mp4',
        quality: null,
        src: 'https://srv.test/Frieren_Ep_01_ITA.mp4',
        headers: { Referer: 'https://aw.test/' },
        priority: 36,
        audioLanguage: 'it',
        hardsubLanguage: null,
      },
      {
        provider: 'animeworld',
        serverName: 'AnimeWorld (SUB ITA)',
        audio: 'sub',
        format: 'mp4',
        quality: null,
        src: 'https://srv.test/Frieren_Ep_01_SUB.mp4',
        headers: { Referer: 'https://aw.test/' },
        priority: 36,
        audioLanguage: 'ja',
        hardsubLanguage: 'it',
      },
    ])
  })
})
