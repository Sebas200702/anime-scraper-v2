import { describe, expect, test } from 'bun:test'
import type { MiruroFetchText } from '../src/libs/miruro/miruro-fetch.js'
import { MiruroProvider } from '../src/libs/video-providers/miruro-provider.js'

const watchHtml = (thumbnails: unknown): string =>
  `<html><body><script>__sveltekit_jjd15k.resolve(1, () => ${JSON.stringify({
    episodeNumber: 1,
    providerOrder: ['hop'],
    tracks: [
      {
        track: 'ssub',
        providers: [
          {
            provider: 'hop',
            servers: [
              {
                server: 'Vid',
                headers: { Referer: 'https://krussdomi.com/' },
                streams: [
                  {
                    url: 'https://s.example/a.m3u8',
                    format: 'hls',
                    quality: null,
                  },
                ],
              },
            ],
            subtitles: [],
            thumbnails,
          },
        ],
      },
    ],
  })})</script></body></html>`

const searchHtml = `<html><body><script>kit.start(app, element, { node_ids: [0, 2], data: [{type:"data",data:${JSON.stringify(
  {
    items: [
      {
        id: 'tok',
        title: { romaji: 'Frieren' },
        external_ids: { animeschedule: ['frieren'], anilist: ['1'], mal: ['1'] },
      },
    ],
  }
)},uses:{}}] });</script></body></html>`

const resolveWith = async (thumbnails: unknown) => {
  const fetchText: MiruroFetchText = async (url) => {
    if (url.includes('/search')) return searchHtml
    if (url.includes('audio=sub')) return watchHtml(thumbnails)
    throw new Error('no dub')
  }
  const provider = new MiruroProvider({ fetchText })
  const result = await provider.resolveEpisode({
    anilistId: 1,
    malId: 1,
    episodeNumber: 1,
    title: 'Frieren',
  })
  return result.sources[0]
}

describe('MiruroProvider thumbnails', () => {
  test('returns the storyboard url with the stream headers', async () => {
    const source = await resolveWith({
      vtt: 'https://subst.krussdomi.com/x/preview.vtt',
      sprite: null,
    })
    expect(source?.thumbnails).toEqual({
      url: 'https://subst.krussdomi.com/x/preview.vtt',
      headers: {
        Referer: 'https://krussdomi.com/',
        Origin: 'https://krussdomi.com',
      },
    })
  })

  test('omits the field when the provider has no storyboard', async () => {
    const source = await resolveWith(false)
    expect(source).toBeDefined()
    expect(source !== undefined && 'thumbnails' in source).toBe(false)
  })
})
