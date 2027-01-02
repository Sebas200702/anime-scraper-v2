import { describe, expect, test } from 'bun:test'
import type {
  MangaPages,
  MangaResolveRequest,
  MangaResolveResult,
} from '../src/libs/manga-providers/types.js'
import type {
  ResolveAndPromoteRequest,
  ResolveAndPromoteResult,
} from '../src/libs/video-providers/registry.js'
import { createProviderServerHandler } from '../src/server/providerServer.js'

const SECRET = 's3cret'
const RESOLVED: MangaResolveResult = {
  resolved: true,
  chaptersPromoted: 12,
  providers: ['mangadex'],
  complete: false,
  pendingProviders: ['weebcentral'],
}
const NOTHING: MangaResolveResult = {
  resolved: false,
  chaptersPromoted: 0,
  providers: [],
  complete: true,
  pendingProviders: [],
}
const VIDEO: ResolveAndPromoteResult = {
  resolved: true,
  sourcesPromoted: 2,
  subtitlesPromoted: 0,
  providers: ['x'],
  complete: true,
  pendingProviders: [],
  sources: [],
  subtitles: [],
}

const post = (path: string, body: unknown, token?: string): Request =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const build = (
  overrides: {
    result?: MangaResolveResult
    full?: Promise<MangaResolveResult>
    pages?: MangaPages | undefined
    now?: () => number
  } = {}
) => {
  const started: MangaResolveRequest[] = []
  const pageCalls: unknown[][] = []
  const videoCalls: ResolveAndPromoteRequest[] = []
  const handler = createProviderServerHandler({
    providerIds: [],
    secret: SECRET,
    now: overrides.now,
    resolve: async (request) => {
      videoCalls.push(request)
      return VIDEO
    },
    startMangaResolve: (request) => {
      started.push(request)
      const result = Promise.resolve(overrides.result ?? RESOLVED)
      return { first: result, full: overrides.full ?? result }
    },
    resolveMangaPages: async (...args) => {
      pageCalls.push(args)
      return overrides.pages
    },
  })
  return { handler, started, pageCalls, videoCalls }
}

describe('POST /v1/resolve-manga', () => {
  test('401 without or with a wrong Bearer secret', async () => {
    const { handler, started } = build()
    const body = { malId: 13 }
    expect((await handler(post('/v1/resolve-manga', body))).status).toBe(401)
    expect(
      (await handler(post('/v1/resolve-manga', body, 'nope'))).status
    ).toBe(401)
    expect(started).toHaveLength(0)
  })

  test('answers the documented shape and forwards the parsed request', async () => {
    const { handler, started } = build()
    const response = await handler(
      post(
        '/v1/resolve-manga',
        {
          malId: 13,
          anilistId: 30013,
          title: 'One Piece',
          synonyms: ['OP'],
          languages: ['en', 'es'],
        },
        SECRET
      )
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      resolved: true,
      chaptersPromoted: 12,
      providers: ['mangadex'],
      complete: false,
      pendingProviders: ['weebcentral'],
    })
    expect(started).toEqual([
      {
        malId: 13,
        anilistId: 30013,
        title: 'One Piece',
        synonyms: ['OP'],
        languages: ['en', 'es'],
      },
    ])
  })

  test.each([
    [{}, 'malId must be a positive integer'],
    [{ malId: 0 }, 'malId must be a positive integer'],
    [{ malId: 1.5 }, 'malId must be a positive integer'],
    [{ malId: 1, anilistId: -2 }, 'anilistId must be a positive integer'],
    [{ malId: 1, title: 5 }, 'title must be a string'],
    [{ malId: 1, synonyms: 'x' }, 'synonyms must be an array of strings'],
    [{ malId: 1, synonyms: [1] }, 'synonyms must be an array of strings'],
    [{ malId: 1, languages: [2] }, 'languages must be an array of strings'],
    [{ malId: 1, forceRefresh: 'y' }, 'forceRefresh must be a boolean'],
    [{ malId: 1, mode: 'some' }, "mode must be 'first' or 'all'"],
    [[], 'Request body must be a JSON object'],
  ])('400 for invalid body %j', async (body, error) => {
    const { handler, started } = build()
    const response = await handler(post('/v1/resolve-manga', body, SECRET))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
    expect(started).toHaveLength(0)
  })

  test('400 for malformed JSON', async () => {
    const { handler } = build()
    const response = await handler(post('/v1/resolve-manga', '{nope', SECRET))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Invalid JSON body' })
  })

  test('mode first answers before the full run completes', async () => {
    let finish!: (result: MangaResolveResult) => void
    const full = new Promise<MangaResolveResult>((resolve) => {
      finish = resolve
    })
    const { handler } = build({ full })
    const response = await handler(
      post('/v1/resolve-manga', { malId: 1, mode: 'first' }, SECRET)
    )
    expect(response.status).toBe(200)
    expect(((await response.json()) as MangaResolveResult).complete).toBe(false)
    finish(RESOLVED)
  })

  test('dedupes concurrent resolves of the same manga and languages', async () => {
    let finish!: (result: MangaResolveResult) => void
    const full = new Promise<MangaResolveResult>((resolve) => {
      finish = resolve
    })
    const { handler, started } = build({ full })
    const body = { malId: 7, languages: ['en'] }
    const a = handler(post('/v1/resolve-manga', body, SECRET))
    const b = handler(post('/v1/resolve-manga', body, SECRET))
    const other = handler(
      post('/v1/resolve-manga', { malId: 7, languages: ['fr'] }, SECRET)
    )
    finish(RESOLVED)
    await Promise.all([a, b, other])
    expect(started.map((request) => request.languages)).toEqual([
      ['en'],
      ['fr'],
    ])
  })

  test('negative cache short-circuits until TTL, forceRefresh bypasses it', async () => {
    let clock = 1_000
    const { handler, started } = build({ result: NOTHING, now: () => clock })
    const send = (extra: object = {}) =>
      handler(post('/v1/resolve-manga', { malId: 9, ...extra }, SECRET))

    expect(
      ((await (await send()).json()) as { cached?: boolean }).cached
    ).toBeUndefined()
    await Promise.resolve()
    const cached = await (await send()).json()
    expect(cached).toEqual({
      resolved: false,
      cached: true,
      chaptersPromoted: 0,
      providers: [],
      complete: true,
      pendingProviders: [],
    })
    expect(started).toHaveLength(1)

    await send({ forceRefresh: true })
    expect(started).toHaveLength(2)

    await Promise.resolve()
    clock += 6 * 60 * 1000
    await send()
    expect(started).toHaveLength(3)
  })

  test('500 with the error message when the resolve rejects', async () => {
    const handler = createProviderServerHandler({
      providerIds: [],
      resolve: async () => VIDEO,
      startMangaResolve: () => {
        const failed = Promise.reject(new Error('db down'))
        failed.catch(() => undefined)
        return { first: failed, full: failed }
      },
    })
    const response = await handler(post('/v1/resolve-manga', { malId: 1 }))
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'db down' })
  })
})

describe('POST /v1/resolve-manga-pages', () => {
  const pages: MangaPages = {
    pages: [{ url: 'https://img.example/1.jpg' }],
    headers: { Referer: 'https://manhwaweb.com/' },
  }

  test('401 without a valid secret', async () => {
    const { handler, pageCalls } = build({ pages })
    const response = await handler(
      post('/v1/resolve-manga-pages', { provider: 'p', ref: 'r' })
    )
    expect(response.status).toBe(401)
    expect(pageCalls).toHaveLength(0)
  })

  test('answers pages, headers and pageCount', async () => {
    const { handler, pageCalls } = build({ pages })
    const response = await handler(
      post(
        '/v1/resolve-manga-pages',
        { provider: 'manhwaweb', ref: 'abc-2_01', language: 'es' },
        SECRET
      )
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      resolved: true,
      pages: [{ url: 'https://img.example/1.jpg' }],
      headers: { Referer: 'https://manhwaweb.com/' },
      pageCount: 1,
    })
    expect(pageCalls).toEqual([['manhwaweb', 'abc-2_01', 'es']])
  })

  test('omits headers when the provider needs none', async () => {
    const { handler } = build({ pages: { pages: [{ url: 'u' }] } })
    const body = await (
      await handler(
        post('/v1/resolve-manga-pages', { provider: 'p', ref: 'r' }, SECRET)
      )
    ).json()
    expect(body).toEqual({
      resolved: true,
      pages: [{ url: 'u' }],
      pageCount: 1,
    })
  })

  test('returns format text and paragraphs for light novel chapters', async () => {
    const { handler } = build({
      pages: {
        format: 'text',
        pages: [],
        text: ['Paragraph one.', 'Paragraph two.'],
      },
    })
    const response = await handler(
      post(
        '/v1/resolve-manga-pages',
        { provider: 'ranobelib', ref: 'r' },
        SECRET
      )
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      resolved: true,
      format: 'text',
      pages: [],
      text: ['Paragraph one.', 'Paragraph two.'],
      pageCount: 2,
    })
  })

  test('resolved false with no pages when nothing is found', async () => {
    const { handler } = build({ pages: undefined })
    const response = await handler(
      post('/v1/resolve-manga-pages', { provider: 'p', ref: 'r' }, SECRET)
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      resolved: false,
      pages: [],
      pageCount: 0,
    })
  })

  test.each([
    [{ ref: 'r' }, 'provider must be a non-empty string'],
    [{ provider: 'p' }, 'ref must be a non-empty string'],
    [{ provider: 'p', ref: 'r', language: 3 }, 'language must be a string'],
    [{ provider: 'p', ref: ' ' }, 'ref must be a non-empty string'],
  ])('400 for invalid body %j', async (body, error) => {
    const { handler, pageCalls } = build({ pages })
    const response = await handler(
      post('/v1/resolve-manga-pages', body, SECRET)
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
    expect(pageCalls).toHaveLength(0)
  })
})

describe('pages route limits', () => {
  test('400 for an oversized ref', async () => {
    const { handler, pageCalls } = build()
    const response = await handler(
      post(
        '/v1/resolve-manga-pages',
        { provider: 'p', ref: 'x'.repeat(2049) },
        SECRET
      )
    )
    expect(response.status).toBe(400)
    expect(pageCalls).toHaveLength(0)
  })
})

describe('manga routes are optional and do not disturb /v1/resolve', () => {
  test('404 for manga endpoints when the deps are omitted', async () => {
    const handler = createProviderServerHandler({
      providerIds: [],
      resolve: async () => VIDEO,
    })
    expect(
      (await handler(post('/v1/resolve-manga', { malId: 1 }))).status
    ).toBe(404)
    expect(
      (
        await handler(
          post('/v1/resolve-manga-pages', { provider: 'p', ref: 'r' })
        )
      ).status
    ).toBe(404)
  })

  test('/v1/resolve keeps its behavior with manga deps present', async () => {
    const { handler, videoCalls, started } = build()
    const response = await handler(
      post('/v1/resolve', { malId: 5, episodeNumber: 3 }, SECRET)
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      resolved: true,
      sourcesPromoted: 2,
      subtitlesPromoted: 0,
      providers: ['x'],
      complete: true,
      pendingProviders: [],
      sources: [],
      subtitles: [],
    })
    expect(videoCalls).toHaveLength(1)
    expect(started).toHaveLength(0)
  })
})
