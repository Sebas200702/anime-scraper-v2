import { describe, expect, test } from 'bun:test'
import { handleOf, pictureUrl } from '../../src/libs/images/authors/handle.js'
import { createProfiles } from '../../src/libs/images/authors/profile.js'

const AVATAR = 'https://pbs.twimg.com/profile_images/12/abc_normal.jpg'
const BIG = 'https://pbs.twimg.com/profile_images/12/abc_400x400.jpg'

describe('X handle of a stored link', () => {
  test.each([
    ['https://x.com/seki0908', 'seki0908'],
    ['http://www.twitter.com/Hysteric_Barbie/', 'Hysteric_Barbie'],
    ['https://twitter.com/@a_b?lang=ja', 'a_b'],
  ])('%s', (url, handle) => expect(handleOf(url)).toBe(handle))

  test.each([
    'https://x.com/intent/user?screen_name=a',
    'https://x.com/hashtag',
    'https://x.com/a/status/1',
    'https://x.com/way_too_long_for_a_handle',
    'https://x.com/a.b',
    'https://x.com.evil.example/a',
    'https://example.com/a',
  ])('rejects %s', (url) => expect(handleOf(url)).toBeNull())
})

describe('picture URL', () => {
  test('takes the 400x400 variant', () => expect(pictureUrl(AVATAR)).toBe(BIG))

  test.each([
    '',
    null,
    'https://abs.twimg.com/sticky/default_profile_images/x_normal.png',
    'https://pbs.twimg.com/sticky/default_profile_images/x_normal.png',
    'http://pbs.twimg.com/profile_images/12/abc_normal.jpg',
    'https://pbs.twimg.com.evil.example/profile_images/12/abc_normal.jpg',
    'https://user@pbs.twimg.com/profile_images/12/abc_normal.jpg',
    'https://pbs.twimg.com/profile_banners/12/1',
  ])('rejects %p', (url) => expect(pictureUrl(url)).toBeNull())
})

const answer = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status })

const profiles = (reply: () => Response | Promise<Response>) => {
  const calls: { url: string; init?: RequestInit }[] = []
  const waits: number[] = []
  let clock = 0
  const client = createProfiles({
    fetch: async (url, init) => {
      calls.push({ url, init })
      return reply()
    },
    wait: async (ms) => {
      waits.push(ms)
      clock += ms
    },
    now: () => clock,
  })
  return { client, calls, waits }
}

describe('FxEmbed profile', () => {
  test('asks the documented API, never x.com, with a generic name', async () => {
    const { client, calls } = profiles(() =>
      answer(200, { code: 200, user: { avatar_url: AVATAR } })
    )
    expect(await client.resolve('abc')).toEqual({ kind: 'picture', url: BIG })
    expect(calls[0]!.url).toBe('https://api.fxtwitter.com/2/profile/abc')
    expect(new Headers(calls[0]!.init?.headers).get('user-agent')).toBe(
      'anime-catalogue-enrich/1.0'
    )
  })

  test.each([
    [200, { code: 200, user: { avatar_url: '' } }, 'none'],
    [200, {}, 'error'],
    [404, { code: 404, message: 'User not found' }, 'miss'],
    [403, {}, 'blocked'],
    [429, {}, 'blocked'],
    [500, {}, 'error'],
  ])('status %i %p is %s', async (status, body, kind) => {
    const { client } = profiles(() => answer(status, body))
    expect((await client.resolve('abc')).kind).toBe(kind as never)
  })

  test('a network error is an error, not a miss', async () => {
    const { client } = profiles(() => Promise.reject(new Error('reset')))
    expect((await client.resolve('abc')).kind).toBe('error')
    expect(await client.probe(BIG)).toBe('unknown')
  })

  test.each([
    [200, 'ok'],
    [404, 'gone'],
    [410, 'gone'],
    [403, 'unknown'],
    [429, 'unknown'],
    [503, 'unknown'],
    [302, 'unknown'],
  ])('a picture answering %i is %s', async (status, state) => {
    const { client, calls } = profiles(() => new Response(null, { status }))
    expect(await client.probe(BIG)).toBe(state as never)
    expect(calls[0]!.init?.method).toBe('HEAD')
    expect(calls[0]!.init?.redirect).toBe('manual')
  })

  test('starts at most two requests a second', async () => {
    const { client, waits } = profiles(() => new Response(null))
    await client.probe(BIG)
    await client.probe(BIG)
    await client.probe(BIG)
    expect(waits).toEqual([500, 500])
  })
})
