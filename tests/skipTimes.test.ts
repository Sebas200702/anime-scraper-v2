import { describe, expect, test } from 'bun:test'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import { parseSkipTimes } from '../src/libs/video-providers/skip-times.js'
import type { NormalizedVideoSource } from '../src/libs/video-providers/types.js'
import { createProviderServerHandler } from '../src/server/providerServer.js'

const OPENING = { kind: 'Opening', startSeconds: 58, endSeconds: 148 } as const
const ENDING = { kind: 'Ending', startSeconds: 1290, endSeconds: 1379 } as const

describe('parseSkipTimes', () => {
  test('maps intro to Opening and outro to Ending', () => {
    expect(
      parseSkipTimes({ start: 58, end: 148 }, { start: 1290, end: 1379 })
    ).toEqual([OPENING, ENDING])
  })

  test('keeps the 20 s and 120 s boundaries and a segment starting at 0', () => {
    expect(
      parseSkipTimes({ start: 0, end: 20 }, { start: 100, end: 220 })
    ).toEqual([
      { kind: 'Opening', startSeconds: 0, endSeconds: 20 },
      { kind: 'Ending', startSeconds: 100, endSeconds: 220 },
    ])
  })

  test.each([
    ['absent marker', { start: 0, end: 0 }],
    ['end before start', { start: 100, end: 50 }],
    ['negative start', { start: -1, end: 60 }],
    ['under 20 s', { start: 10, end: 29.9 }],
    ['over 120 s', { start: 10, end: 130.1 }],
    ['string values', { start: '58', end: '148' }],
    ['non-finite end', { start: 0, end: Number.POSITIVE_INFINITY }],
    ['NaN start', { start: Number.NaN, end: 90 }],
    ['missing end', { start: 58 }],
    ['not an object', 'intro'],
    ['array', [58, 148]],
    ['null', null],
    ['undefined', undefined],
  ])('drops an invalid segment: %s', (_name, segment) => {
    expect(parseSkipTimes(segment, segment)).toBeUndefined()
    expect(parseSkipTimes(segment, { start: 1290, end: 1379 })).toEqual([
      ENDING,
    ])
  })
})

const source: NormalizedVideoSource = {
  provider: 'stub',
  serverName: 'S',
  audio: 'sub',
  format: 'hls',
  quality: null,
  src: 'https://cdn.example.com/a.m3u8',
  headers: null,
  priority: 10,
  audioLanguage: 'ja',
  hardsubLanguage: null,
  skipTimes: [OPENING, ENDING],
}

describe('skipTimes passthrough', () => {
  test('survives registry resolveAll', async () => {
    const registry = new ProviderRegistry([
      {
        id: 'stub',
        resolveEpisode: async () => ({ sources: [source], subtitles: [] }),
      },
    ])
    const result = await registry.resolveAll({ malId: 1, episodeNumber: 1 })
    expect(result.sources[0]?.skipTimes).toEqual([OPENING, ENDING])
  })

  test('is sent by /v1/resolve', async () => {
    const handler = createProviderServerHandler({
      providerIds: ['stub'],
      resolve: async () => ({
        resolved: true,
        sourcesPromoted: 1,
        subtitlesPromoted: 0,
        providers: ['stub'],
        complete: true,
        pendingProviders: [],
        sources: [source],
        subtitles: [],
      }),
    })
    const response = await handler(
      new Request('http://localhost/v1/resolve', {
        method: 'POST',
        body: JSON.stringify({ malId: 1, episodeNumber: 1 }),
      })
    )
    const body = (await response.json()) as {
      sources: NormalizedVideoSource[]
    }
    expect(body.sources[0]?.skipTimes).toEqual([OPENING, ENDING])
  })
})
