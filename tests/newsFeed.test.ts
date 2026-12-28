import { describe, expect, test } from 'bun:test'
import { newsFeed, newsFeeds } from '../src/libs/news/feeds.js'
import { newsGet } from '../src/libs/news/http.js'
import { robotsAllows } from '../src/libs/news/robots.js'
import { parseFeed } from '../src/libs/news/rss.js'
import { normalizeUrl } from '../src/libs/news/url.js'
import { READER, processNewsFeed } from '../src/processors/news.js'
import { fetchNewsFeed } from '../src/services/news.js'
import type { ScrapingTask } from '../src/types/index.js'
import { item, rss } from './newsFixtures.js'

const ann = newsFeed('ann')!
const ready = async () => true
const HOST = 'https://www.animenewsnetwork.com'
const task = (feed: string, payload = {}) =>
  ({ id: 1, payload: { feed, ...payload } }) as unknown as ScrapingTask

/** `fetch` falso: registra las peticiones y responde por URL. */
const fake = (routes: Record<string, () => Response>) => {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> })
    return (routes[url] ?? (() => new Response('', { status: 404 })))()
  }
  return { fetch, calls }
}

describe('news: feeds', () => {
  test('cinco encendidas, dos apagadas, un interruptor cada una', () => {
    expect(
      newsFeeds()
        .filter((f) => f.enabled)
        .map((f) => f.id)
    ).toEqual(['ann', 'mal', 'animeCorner', 'anmoSugoi'])
    process.env.NEWS_FEED_ANN = 'off'
    expect(newsFeed('ann')!.enabled).toBe(false)
    delete process.env.NEWS_FEED_ANN
  })

  test('una fuente apagada no hace ninguna petición', async () => {
    const { fetch, calls } = fake({})
    expect(
      await fetchNewsFeed(task('animeUk'), undefined, { fetch, ready })
    ).toBeNull()
    expect(calls).toEqual([])
  })

  test('quita el rastreo de las URLs', () => {
    expect(
      normalizeUrl('http://a.test/n/1?_location=rss&utm_source=x&id=2#c')
    ).toBe('https://a.test/n/1?id=2')
    expect(normalizeUrl('javascript:alert(1)')).toBeNull()
  })

  test('lee items, decodifica el título y descarta otros hosts', () => {
    const xml = rss(
      item(`${HOST}/news/a?utm_medium=rss`, 'A &amp;#8217;B&amp;#8217;') +
        item('https://evil.test/x', 'Otro')
    )
    const [entry, ...rest] = parseFeed(xml, ann)
    expect(rest).toEqual([])
    expect(entry).toMatchObject({ url: `${HOST}/news/a`, title: 'A ’B’' })
    expect(entry!.publishedAt?.toISOString()).toBe('2026-12-26T10:00:00.000Z')
  })

  test('no resuelve entidades externas', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY x SYSTEM
      "file:///etc/passwd">]><rss><channel>${item(`${HOST}/a`, 't &x;')}
      </channel></rss>`
    expect(parseFeed(xml, ann)[0]!.title).not.toContain('root:')
  })

  test('una página que no es un feed es un error', () => {
    expect(() => parseFeed('<html></html>', ann)).toThrow()
  })

  test('robots: gana la regla más larga y el grupo propio', () => {
    const body = 'User-agent: *\nDisallow: /news/\nAllow: /news/rss.xml\n'
    expect(robotsAllows(body, `${HOST}/news/rss.xml`)).toBe(true)
    expect(robotsAllows(body, `${HOST}/news/1`)).toBe(false)
    const other = 'User-agent: ClaudeBot\nDisallow: /\n'
    expect(robotsAllows(other, `${HOST}/news/1`)).toBe(true)
  })

  test('tope de tamaño y solo el host de la fuente', async () => {
    const big = fake({ [ann.url]: () => new Response('x'.repeat(100)) })
    const options = { source: ann.url, fetch: big.fetch, maxBytes: 10 }
    await expect(newsGet(ann.url, options)).rejects.toThrow('over 10 bytes')
    const moved = fake({
      [ann.url]: () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/' },
        }),
    })
    await expect(
      newsGet(ann.url, { source: ann.url, fetch: moved.fetch })
    ).rejects.toThrow('Off-host')
    expect(moved.calls).toHaveLength(1)
  })

  test('petición condicional: 304 no trae items y conserva validadores', async () => {
    const { fetch, calls } = fake({
      [ann.url]: () => new Response(null, { status: 304 }),
    })
    const raw = await fetchNewsFeed(
      task('ann', {
        etag: '"v1"',
        reader: READER,
        robots: { fetchedAt: Date.now(), body: '' },
      }),
      undefined,
      { fetch, ready }
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]!.headers['If-None-Match']).toBe('"v1"')
    expect(calls[0]!.headers['User-Agent']).not.toContain('@')
    expect(raw).toMatchObject({ entries: [], state: { etag: '"v1"' } })
  })

  test('unas reglas nuevas releen el feed entero, una sola vez', async () => {
    const saved = {
      etag: '"v1"',
      lastModified: 'Sat, 26 Dec 2026 10:00:00 GMT',
      robots: { fetchedAt: Date.now(), body: '' },
    }
    for (const old of [{}, { reader: READER - 1 }]) {
      const { fetch, calls } = fake({
        [ann.url]: () => new Response(rss(''), { headers: { etag: '"v2"' } }),
      })
      const raw = await fetchNewsFeed(
        task('ann', { ...saved, ...old }),
        undefined,
        { fetch, ready }
      )
      expect(calls[0]!.headers['If-None-Match']).toBeUndefined()
      expect(calls[0]!.headers['If-Modified-Since']).toBeUndefined()
      expect(raw!.state).toMatchObject({ etag: '"v2"', reader: READER })
    }
  })

  test('403 y Retry-After no se rodean', async () => {
    const robots = { robots: { fetchedAt: Date.now(), body: '' } }
    const blocked = fake({
      [ann.url]: () => new Response('', { status: 403 }),
    })
    await expect(
      fetchNewsFeed(task('ann', robots), undefined, {
        fetch: blocked.fetch,
        ready,
      })
    ).rejects.toMatchObject({ reason: 'blocked:source' })
    expect(blocked.calls).toHaveLength(1)
    const limited = fake({
      [ann.url]: () =>
        new Response('', { status: 429, headers: { 'retry-after': '120' } }),
    })
    await expect(
      fetchNewsFeed(task('ann', robots), undefined, {
        fetch: limited.fetch,
        ready,
      })
    ).rejects.toMatchObject({ retryAfterMs: 120_000 })
  })

  const page = `${HOST}/news/1`
  const routes = (pageResponse: () => Response) => ({
    [`${HOST}/robots.txt`]: () => new Response(''),
    [ann.url]: () =>
      new Response(rss(item(page, 'A') + item(`${HOST}/news/2`, 'B')), {
        headers: { etag: '"m"' },
      }),
    [page]: pageResponse,
  })
  const deps = {
    ready,
    save: async () => {},
    sleep: async () => {},
    isPublic: async () => true,
    known: async () => new Set([`${HOST}/news/2`]),
  }

  test('MAL: su página no se lee, queda lo del feed', async () => {
    const mal = newsFeed('mal')!
    const { fetch, calls } = fake({
      'https://myanimelist.net/robots.txt': () => new Response(''),
      [mal.url]: () =>
        new Response(rss(item('https://myanimelist.net/news/1', 'A'))),
    })
    const raw = await fetchNewsFeed(task('mal'), undefined, { ...deps, fetch })
    expect(calls).toHaveLength(2)
    expect(raw!.entries).toHaveLength(1)
  })

  test('lee solo la página de lo nuevo', async () => {
    const { fetch, calls } = fake(
      routes(
        () =>
          new Response(`<div class="meat">Official site:
            <a href="https://show.test/">https://show.test/</a></div>`)
      )
    )
    const raw = await fetchNewsFeed(task('ann'), undefined, { ...deps, fetch })
    const result = processNewsFeed(raw, task('ann'))!
    expect(calls.map((c) => c.url)).not.toContain(`${HOST}/news/2`)
    expect(result.items[0]).toMatchObject({
      facts: { officialSite: 'https://show.test/' },
    })
    expect(result.state.etag).toBe('"m"')
  })

  test('una página que falla se reintenta: sin item ni validadores', async () => {
    const { fetch } = fake(routes(() => new Response('', { status: 503 })))
    const raw = await fetchNewsFeed(task('ann'), undefined, { ...deps, fetch })
    expect(raw!.entries.map((e) => e.title)).toEqual(['B'])
    expect(raw!.state.etag).toBe('')
  })
})
