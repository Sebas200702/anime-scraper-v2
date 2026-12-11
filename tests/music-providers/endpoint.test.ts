import { describe, expect, test } from 'bun:test'
import type { NormalizedMusicSource } from '../../src/libs/music-providers/types.js'
import { createProviderServerHandler } from '../../src/server/providerServer.js'

const SECRET = 's3cret'
const hit: NormalizedMusicSource = {
  provider: 'animethemes',
  kind: 'full',
  audioUrl: 'https://a.animethemes.moe/x.ogg',
  resolution: '1080',
  songId: 100,
}

const build = (
  resolveMusic: (
    id: number
  ) => Promise<{ sources: readonly NormalizedMusicSource[] } | null>
) =>
  createProviderServerHandler({
    providerIds: [],
    secret: SECRET,
    resolve: async () => {
      throw new Error('episode resolve must not be called')
    },
    resolveMusic,
  })

const post = (body: unknown, auth: string | null = `Bearer ${SECRET}`) =>
  new Request('http://x/v1/resolve-music', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(auth ? { authorization: auth } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

describe('POST /v1/resolve-music', () => {
  test('401 on missing or wrong bearer, provider untouched', async () => {
    let calls = 0
    const handler = build(async () => (calls++, { sources: [] }))
    for (const auth of [null, 'Bearer nope']) {
      const res = await handler(post({ musicId: 1 }, auth))
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Unauthorized' })
    }
    expect(calls).toBe(0)
  })

  test('400 on invalid JSON or invalid musicId', async () => {
    let calls = 0
    const handler = build(async () => (calls++, { sources: [] }))
    const cases: Array<[unknown, string]> = [
      ['{not json', 'Invalid JSON body'],
      [[], 'Request body must be a JSON object'],
      [{}, 'musicId must be a positive integer'],
      [{ musicId: 0 }, 'musicId must be a positive integer'],
      [{ musicId: '5' }, 'musicId must be a positive integer'],
      [{ musicId: 1.5 }, 'musicId must be a positive integer'],
    ]
    for (const [body, error] of cases) {
      const res = await handler(post(body))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error })
    }
    expect(calls).toBe(0)
  })

  test('404 NotFound when the music id does not exist', async () => {
    const handler = build(async () => null)
    const res = await handler(post({ musicId: 9 }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'NotFound' })
  })

  test('200 with sources', async () => {
    const seen: number[] = []
    const handler = build(async (id) => (seen.push(id), { sources: [hit] }))
    const res = await handler(post({ musicId: 7 }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sources: [hit] })
    expect(seen).toEqual([7])
  })

  test('200 with an empty array when nothing is found', async () => {
    const handler = build(async () => ({ sources: [] }))
    const res = await handler(post({ musicId: 7 }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sources: [] })
  })

  test('de-dups concurrent requests for the same musicId', async () => {
    let calls = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    const handler = build(async () => {
      calls++
      await gate
      return { sources: [hit] }
    })
    const a = handler(post({ musicId: 7 }))
    const b = handler(post({ musicId: 7 }))
    release()
    const [ra, rb] = await Promise.all([a, b])
    expect(calls).toBe(1)
    expect(await ra.json()).toEqual({ sources: [hit] })
    expect(await rb.json()).toEqual({ sources: [hit] })
  })

  test('500 when the resolver throws, and the in-flight slot is freed', async () => {
    let calls = 0
    const handler = build(async () => {
      calls++
      if (calls === 1) throw new Error('db down')
      return { sources: [hit] }
    })
    const first = await handler(post({ musicId: 7 }))
    expect(first.status).toBe(500)
    expect(await first.json()).toEqual({ error: 'db down' })
    const second = await handler(post({ musicId: 7 }))
    expect(second.status).toBe(200)
  })

  test('404 Not found when the music resolver is not configured', async () => {
    const handler = createProviderServerHandler({
      providerIds: [],
      secret: SECRET,
      resolve: async () => {
        throw new Error('unused')
      },
    })
    const res = await handler(post({ musicId: 7 }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Not found' })
  })
})

describe('POST /v1/resolve regression', () => {
  const handler = build(async () => ({ sources: [] }))
  const resolvePost = (body: unknown, auth: string | null) =>
    new Request('http://x/v1/resolve', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(auth ? { authorization: auth } : {}),
      },
      body: JSON.stringify(body),
    })

  test('still 401 without the bearer secret', async () => {
    const res = await handler(resolvePost({ malId: 1, episodeNumber: 1 }, null))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  test('still 400 on an invalid payload', async () => {
    const res = await handler(resolvePost({ malId: 1 }, `Bearer ${SECRET}`))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'episodeNumber must be a positive integer',
    })
  })
})
