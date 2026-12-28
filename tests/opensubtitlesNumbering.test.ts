import { describe, expect, test } from 'bun:test'
import { OpenSubtitlesProvider } from '../src/libs/video-providers/opensubtitles-provider.js'

const HOUR_MS = 60 * 60 * 1000
const OS = 'https://os.test/subtitles/series'

type Mapping = Record<string, unknown> | 'network-error'

/**
 * Fake ani.zip and OpenSubtitles. Each ani.zip request takes the next mapping;
 * the last one repeats.
 */
const setup = (...mappings: Mapping[]) => {
  const mappingRequests: string[] = []
  const subtitleRequests: string[] = []
  let clock = 0

  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input)
    if (url.startsWith('https://ani.test/')) {
      mappingRequests.push(url)
      const next = mappings[
        Math.min(mappingRequests.length, mappings.length) - 1
      ] as Mapping
      if (next === 'network-error') throw new Error('ECONNREFUSED')
      return Response.json(next)
    }

    subtitleRequests.push(url)
    return Response.json({
      subtitles: [{ lang: 'eng', url: 'https://subs.example.com/en.srt' }],
    })
  }) as typeof fetch

  const provider = new OpenSubtitlesProvider({
    fetchImpl,
    aniZipBaseUrl: 'https://ani.test',
    openSubtitlesBaseUrl: 'https://os.test',
    now: () => clock,
  })

  return {
    provider,
    mappingRequests,
    subtitleRequests,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

const mapping = (
  episodes?: Record<string, unknown>
): Record<string, unknown> => ({
  mappings: { imdb_id: 'tt2560140' },
  ...(episodes === undefined ? {} : { episodes }),
})

const entry = (seasonNumber: unknown, episodeNumber: unknown) => ({
  seasonNumber,
  episodeNumber,
})

const TRACK = {
  provider: 'opensubtitles',
  language: 'en',
  src: 'https://subs.example.com/en.srt',
}

describe('OpenSubtitlesProvider episode numbering', () => {
  test('asks for the season of a later season entry', async () => {
    const { provider, subtitleRequests } = setup(
      mapping({
        '2': {
          ...entry(2, 2),
          absoluteEpisodeNumber: 27,
          episode: '2',
        },
      })
    )

    const tracks = await provider.resolveSubtitles({
      malId: 25777,
      episodeNumber: 2,
    })

    expect(tracks).toEqual([TRACK])
    expect(subtitleRequests).toEqual([`${OS}/tt2560140:2:2.json`])
  })

  test('shifts the episode number for a second cour', async () => {
    const { provider, subtitleRequests } = setup(mapping({ '2': entry(3, 14) }))

    await provider.resolveSubtitles({ malId: 38524, episodeNumber: 2 })

    expect(subtitleRequests).toEqual([`${OS}/tt2560140:3:14.json`])
  })

  test('keeps season 1 for a first season entry', async () => {
    const { provider, subtitleRequests } = setup(mapping({ '5': entry(1, 5) }))

    await provider.resolveSubtitles({ malId: 16498, episodeNumber: 5 })

    expect(subtitleRequests).toEqual([`${OS}/tt2560140:1:5.json`])
  })

  test.each([
    ['no episodes object', undefined],
    ['no entry for the episode', { '1': entry(2, 1) }],
    ['a null entry', { '2': null }],
    ['a missing season number', { '2': { episodeNumber: 2 } }],
    ['a missing episode number', { '2': { seasonNumber: 2 } }],
    ['season zero', { '2': entry(0, 2) }],
    ['a negative episode number', { '2': entry(2, -1) }],
    ['a fractional episode number', { '2': entry(2, 2.5) }],
    ['a string season number', { '2': entry('2', 2) }],
  ])(
    'returns no track and no subtitle request with %s',
    async (_, episodes) => {
      const { provider, subtitleRequests } = setup(mapping(episodes))

      const tracks = await provider.resolveSubtitles({
        malId: 25777,
        episodeNumber: 2,
      })

      expect(tracks).toEqual([])
      expect(subtitleRequests).toEqual([])
    }
  )

  test('uses an explicit season with the lookup episode number', async () => {
    const { provider, subtitleRequests, mappingRequests, advance } = setup(
      mapping({ '2': entry(3, 14) })
    )

    await provider.resolveSubtitles({
      malId: 38524,
      season: 4,
      episodeNumber: 2,
    })
    advance(2 * HOUR_MS)
    await provider.resolveSubtitles({
      malId: 38524,
      season: 4,
      episodeNumber: 9,
    })

    expect(subtitleRequests).toEqual([
      `${OS}/tt2560140:4:2.json`,
      `${OS}/tt2560140:4:9.json`,
    ])
    expect(mappingRequests).toHaveLength(1)
  })

  test('requests the mapping once for two known episodes', async () => {
    const { provider, mappingRequests, advance } = setup(
      mapping({ '1': entry(2, 1), '2': entry(2, 2) })
    )

    await provider.resolveSubtitles({ malId: 25777, episodeNumber: 1 })
    advance(2 * HOUR_MS)
    await provider.resolveSubtitles({ malId: 25777, episodeNumber: 2 })

    expect(mappingRequests).toHaveLength(1)
  })

  test('fetches the mapping again for a missing episode after an hour', async () => {
    const { provider, mappingRequests, subtitleRequests, advance } = setup(
      mapping({ '1': entry(2, 1) }),
      mapping({ '1': entry(2, 1), '2': entry(2, 2) })
    )
    const lookup = { malId: 25777, episodeNumber: 2 }

    expect(await provider.resolveSubtitles(lookup)).toEqual([])
    advance(HOUR_MS - 1)
    expect(await provider.resolveSubtitles(lookup)).toEqual([])
    expect(mappingRequests).toHaveLength(1)

    advance(1)
    expect(await provider.resolveSubtitles(lookup)).toEqual([TRACK])
    expect(mappingRequests).toHaveLength(2)
    expect(subtitleRequests).toEqual([`${OS}/tt2560140:2:2.json`])
  })

  test('keeps the cached mapping and waits when a refetch fails', async () => {
    const { provider, mappingRequests, subtitleRequests, advance } = setup(
      mapping({ '1': entry(2, 1) }),
      'network-error'
    )
    const missing = { malId: 25777, episodeNumber: 2 }

    await provider.resolveSubtitles(missing)
    advance(HOUR_MS)
    expect(await provider.resolveSubtitles(missing)).toEqual([])
    expect(await provider.resolveSubtitles(missing)).toEqual([])
    await provider.resolveSubtitles({ malId: 25777, episodeNumber: 1 })

    expect(mappingRequests).toHaveLength(2)
    expect(await provider.resolveImdbId(25777)).toBe('tt2560140')
    expect(subtitleRequests).toEqual([`${OS}/tt2560140:2:1.json`])
  })
})
