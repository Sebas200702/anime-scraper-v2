import { afterEach, describe, expect, test } from 'bun:test'
import { fetchMusicMeta } from '../src/services/musicMeta.js'
import { track } from './appleFixtures.js'

const original = globalThis.fetch
afterEach(() => {
  globalThis.fetch = original
})

const run = async (body: unknown, appleUrl?: string) => {
  const urls: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input))
    return new Response(JSON.stringify(body), {
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  const result = await fetchMusicMeta({
    payload: { musicId: 1, appleId: '5', appleUrl },
  } as never)
  return { result, urls }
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
})
