import { afterEach, describe, expect, test } from 'bun:test'
import {
  type MusicMetaPayload,
  fetchMusicMeta,
} from '../src/services/musicMeta.js'
import { track } from './appleFixtures.js'

const original = globalThis.fetch
afterEach(() => {
  globalThis.fetch = original
})

const run = async (body: unknown, appleUrl?: string, status = 200) => {
  const urls: string[] = []
  const slots: unknown[] = []
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    urls.push(String(input))
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  const result = await fetchMusicMeta(
    { payload: { musicId: 1, appleId: '5', appleUrl } } as never,
    undefined,
    {
      acquire: async (key, limits) => {
        slots.push([key, limits])
        return { waitedMs: 0, sleptMs: 0 }
      },
    }
  ).catch((error: Error) => error)
  return { result: result as MusicMetaPayload, urls, slots }
}

describe('fetchMusicMeta apple', () => {
  test("uses the link's country", async () => {
    const { result, urls } = await run(
      { results: [track(5)] },
      'https://music.apple.com/us/album/x/1?i=5'
    )
    expect(urls).toHaveLength(1)
    expect(urls[0]).toContain('country=us')
    expect(result.itunes?.album).toBe('Album 5')
  })

  test('a miss is an answer, not a failure to retry', async () => {
    const { result, urls } = await run({ results: [] })
    expect(urls.map((u) => new URL(u).searchParams.get('country'))).toEqual([
      'jp',
      'us',
    ])
    expect(result.itunes).toBeNull()
  })

  test('another track is not accepted', async () => {
    const { result } = await run({ results: [track(6)] })
    expect(result.itunes).toBeNull()
  })

  test('every Apple request takes one of 20 slots a minute', async () => {
    const slot = ['itunes.apple.com', { perMinute: 20 }]
    const { slots, urls } = await run({ results: [] })
    expect(urls).toHaveLength(2)
    expect(slots).toEqual([slot, slot])
  })

  test('a refused request is not retried outside the limit', async () => {
    const { slots, urls } = await run({}, undefined, 429)
    expect(urls).toHaveLength(1)
    expect(slots).toHaveLength(1)
  })
})
