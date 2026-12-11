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
  provider: string,
  url: string,
  subtitles: Array<{ language: string; file: string; label?: string }> = []
): string =>
  `<html><body><script>__sveltekit_jjd15k.resolve(1, () => ${JSON.stringify({
    episodeNumber: 1,
    providerOrder: [provider],
    tracks: [
      {
        track,
        providers: [
          {
            provider,
            servers: [
              {
                server: 's1',
                streams: [{ url, format: 'hls', quality: '1080p' }],
              },
            ],
            subtitles,
          },
        ],
      },
    ],
  })})</script></body></html>`

const SEARCH = 'https://miruro.tv/search?q=Frieren'
const WATCH_SUB = 'https://miruro.tv/watch/tok/frieren?ep=1&audio=sub'
const WATCH_DUB = 'https://miruro.tv/watch/tok/frieren?ep=1&audio=dub'

const searchHtml = kitStart({
  items: [
    {
      id: 'tok',
      title: { romaji: 'Frieren' },
      external_ids: { animeschedule: ['frieren'], anilist: ['1'], mal: ['1'] },
    },
  ],
})

const lookup = { anilistId: 1, malId: 1, episodeNumber: 1, title: 'Frieren' }

describe('MiruroProvider languages and concurrency', () => {
  test('requests sub and dub watch pages concurrently', async () => {
    let inFlight = 0
    let maxInFlight = 0
    const fetchText: MiruroFetchText = async (url) => {
      if (url === SEARCH) return searchHtml
      if (url !== WATCH_SUB && url !== WATCH_DUB) {
        throw new MiruroFetchError('not_found', url)
      }
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 20))
      inFlight -= 1
      return url === WATCH_SUB
        ? watchHtml('ssub', 'sun', 'https://cdn.example.com/sub.m3u8')
        : watchHtml('dub', 'bee', 'https://cdn.example.com/dub.m3u8')
    }
    const result = await new MiruroProvider({
      miruroOrigin: 'https://miruro.tv',
      fetchText,
    }).resolveEpisode(lookup)
    expect(maxInFlight).toBe(2)
    expect(result.sources).toHaveLength(2)
  })

  test('keeps one audio when the other watch page fails', async () => {
    const fetchText: MiruroFetchText = async (url) => {
      if (url === SEARCH) return searchHtml
      if (url === WATCH_SUB) {
        return watchHtml('ssub', 'sun', 'https://cdn.example.com/sub.m3u8')
      }
      throw new MiruroFetchError('transient', 'HTTP 503')
    }
    const result = await new MiruroProvider({
      miruroOrigin: 'https://miruro.tv',
      fetchText,
    }).resolveEpisode(lookup)
    expect(result.sources.map((s) => s.audio)).toEqual(['sub'])
  })

  test('sets audioLanguage ja for sub and en for dub, no hardsub', async () => {
    const fetchText: MiruroFetchText = async (url) => {
      if (url === SEARCH) return searchHtml
      return url === WATCH_SUB
        ? watchHtml('ssub', 'sun', 'https://cdn.example.com/sub.m3u8')
        : watchHtml('dub', 'bee', 'https://cdn.example.com/dub.m3u8')
    }
    const result = await new MiruroProvider({
      miruroOrigin: 'https://miruro.tv',
      fetchText,
    }).resolveEpisode(lookup)
    const byAudio = new Map(result.sources.map((s) => [s.audio, s]))
    expect(byAudio.get('sub')).toMatchObject({
      audioLanguage: 'ja',
      hardsubLanguage: null,
    })
    expect(byAudio.get('dub')).toMatchObject({
      audioLanguage: 'en',
      hardsubLanguage: null,
    })
  })

  test('keeps the upstream subtitle label', async () => {
    const fetchText: MiruroFetchText = async (url) => {
      if (url === SEARCH) return searchHtml
      if (url === WATCH_SUB) {
        return watchHtml('ssub', 'sun', 'https://cdn.example.com/sub.m3u8', [
          {
            language: 'sp',
            label: 'Spanish (Latin American)',
            file: 'https://cdn.example.com/es.vtt',
          },
        ])
      }
      throw new MiruroFetchError('not_found', url)
    }
    const result = await new MiruroProvider({
      miruroOrigin: 'https://miruro.tv',
      fetchText,
    }).resolveEpisode({ ...lookup, preferredAudio: ['sub'] })
    expect(result.subtitles).toEqual([
      {
        provider: 'sun',
        language: 'sp',
        label: 'Spanish (Latin American)',
        src: 'https://cdn.example.com/es.vtt',
      },
    ])
  })
})
