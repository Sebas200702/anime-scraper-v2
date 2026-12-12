import { describe, expect, test } from 'bun:test'
import { ProviderRegistry } from '../src/libs/video-providers/registry.js'
import type { VideoSourceProvider } from '../src/libs/video-providers/types.js'

const provider = (
  audioLanguage: string | null,
  hardsubLanguage: string | null
): VideoSourceProvider => ({
  id: 'stub',
  resolveEpisode: async () => ({
    sources: [
      {
        provider: 'stub',
        serverName: 'S',
        audio: 'sub',
        format: 'hls',
        quality: null,
        src: 'https://cdn.example.com/a.m3u8',
        headers: null,
        priority: 10,
        audioLanguage,
        hardsubLanguage,
      },
    ],
    subtitles: [],
  }),
})

const request = {
  malId: 1,
  anilistId: 1,
  title: 'T',
  episodeId: 5,
  episodeNumber: 1,
}

describe('resolved source language fields', () => {
  test('resolveAndPromote returns audio and hardsub languages', async () => {
    const result = await new ProviderRegistry([
      provider('ja', 'es'),
    ]).resolveAndPromote(request)
    expect(result.sources[0]).toMatchObject({
      audioLanguage: 'ja',
      hardsubLanguage: 'es',
    })
  })

  test('null languages are returned as null', async () => {
    const result = await new ProviderRegistry([
      provider(null, null),
    ]).resolveAndPromote(request)
    expect(result.sources[0]).toHaveProperty('audioLanguage', null)
    expect(result.sources[0]).toHaveProperty('hardsubLanguage', null)
  })
})
