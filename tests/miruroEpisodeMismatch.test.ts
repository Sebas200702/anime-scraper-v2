import { describe, expect, test } from 'bun:test'
import {
  MiruroFetchError,
  type MiruroFetchText,
} from '../src/libs/miruro/miruro-fetch.js'
import { MiruroProvider } from '../src/libs/video-providers/miruro-provider.js'

const kitStart = (data: unknown): string =>
  `<html><body><script>kit.start(app, element, { node_ids: [0, 2], data: [{type:"data",data:${JSON.stringify(data)},uses:{}}] });</script></body></html>`

const watchHtml = (
  track: 'ssub' | 'dub',
  episodeNumber: number,
  url: string
): string =>
  `<html><body><script>__sveltekit_jjd15k.resolve(1, () => ${JSON.stringify({
    episodeNumber,
    providerOrder: ['sun'],
    tracks: [
      {
        track,
        providers: [
          {
            provider: 'sun',
            servers: [
              {
                server: 's1',
                streams: [{ url, format: 'hls', quality: '1080p' }],
              },
            ],
            subtitles: [],
          },
        ],
      },
    ],
  })})</script></body></html>`

const SEARCH = 'https://miruro.tv/search?q=Show'
const watchUrl = (episode: number, audio: 'sub' | 'dub'): string =>
  `https://miruro.tv/watch/tok/show?ep=${episode}&audio=${audio}`

const searchHtml = kitStart({
  items: [
    {
      id: 'tok',
      title: { romaji: 'Show' },
      external_ids: { animeschedule: ['show'], anilist: ['1'], mal: ['1'] },
    },
  ],
})

const lookup = { anilistId: 1, malId: 1, episodeNumber: 11, title: 'Show' }

/** Miruro answers any `?ep=` with the episode in `served` (its latest). */
const providerServing = (served: number): MiruroProvider => {
  const fetchText: MiruroFetchText = async (url) => {
    if (url === SEARCH) return searchHtml
    if (url === watchUrl(11, 'sub')) {
      return watchHtml('ssub', served, 'https://cdn.example.com/sub.m3u8')
    }
    if (url === watchUrl(11, 'dub')) {
      return watchHtml('dub', served, 'https://cdn.example.com/dub.m3u8')
    }
    throw new MiruroFetchError('not_found', url)
  }
  return new MiruroProvider({ miruroOrigin: 'https://miruro.tv', fetchText })
}

describe('MiruroProvider episode guard', () => {
  test('drops sources when the page serves another episode', async () => {
    const result = await providerServing(10).resolveEpisode(lookup)
    expect(result.sources).toHaveLength(0)
    expect(result.subtitles).toHaveLength(0)
  })

  test('keeps sources when the page serves the requested episode', async () => {
    const result = await providerServing(11).resolveEpisode(lookup)
    expect(result.sources).toHaveLength(2)
  })
})
