import { describe, expect, test } from 'bun:test'
import { createProviderServerHandler } from '../../src/server/providerServer.js'

const SECRET = 's3cret'
const build = (
  deps: Partial<Parameters<typeof createProviderServerHandler>[0]> = {}
) =>
  createProviderServerHandler({
    providerIds: [],
    secret: SECRET,
    resolve: async () => {
      throw new Error('unused')
    },
    ...deps,
  })
const post = (
  path: string,
  body: unknown,
  auth: string | null = `Bearer ${SECRET}`
) =>
  new Request(`http://x${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(auth ? { authorization: auth } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const preview = {
  provider: 'itunes',
  previewUrl: 'https://p/x.m4a',
  trackName: 'Tank!',
  artistName: 'S',
  matchScore: 1,
}
const lyrics = {
  source: 'lrclib',
  synced: true,
  lrc: '[00:01.00]a',
  matchScore: 1,
}

const cases = [
  {
    path: '/v1/resolve-preview',
    dep: 'resolvePreview',
    ok: { previews: [preview] },
    empty: { previews: [] },
  },
  {
    path: '/v1/resolve-lyrics',
    dep: 'resolveLyrics',
    ok: { lyrics },
    empty: { lyrics: null },
  },
] as const

for (const c of cases) {
  describe(`POST ${c.path}`, () => {
    const withResolver = (fn: (id: number) => Promise<unknown>) =>
      build({ [c.dep]: fn } as never)

    test('401 on missing or wrong bearer, resolver untouched', async () => {
      let calls = 0
      const h = withResolver(async () => (calls++, c.ok))
      for (const auth of [null, 'Bearer nope']) {
        const res = await h(post(c.path, { musicId: 1 }, auth))
        expect(res.status).toBe(401)
        expect(await res.json()).toEqual({ error: 'Unauthorized' })
      }
      expect(calls).toBe(0)
    })

    test('400 on invalid JSON / musicId', async () => {
      const h = withResolver(async () => c.ok)
      for (const [body, error] of [
        ['{no', 'Invalid JSON body'],
        [{}, 'musicId must be a positive integer'],
        [{ musicId: 0 }, 'musicId must be a positive integer'],
      ] as const) {
        const res = await h(post(c.path, body))
        expect(res.status).toBe(400)
        expect(await res.json()).toEqual({ error })
      }
    })

    test('404 NotFound for a missing music row', async () => {
      const res = await withResolver(async () => null)(
        post(c.path, { musicId: 9 })
      )
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'NotFound' })
    })

    test('200 with the result and an empty shape', async () => {
      const ok = await withResolver(async () => c.ok)(
        post(c.path, { musicId: 7 })
      )
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual(c.ok)
      const empty = await withResolver(async () => c.empty)(
        post(c.path, { musicId: 7 })
      )
      expect(await empty.json()).toEqual(c.empty)
    })

    test('500 when the resolver throws', async () => {
      const res = await withResolver(async () => {
        throw new Error('db down')
      })(post(c.path, { musicId: 7 }))
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'db down' })
    })

    test('404 Not found when not configured', async () => {
      const res = await build()(post(c.path, { musicId: 7 }))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'Not found' })
    })
  })
}
