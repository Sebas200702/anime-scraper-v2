/** Hostile pages and servers, against local servers; every value is invented. */
import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArticle } from '../src/libs/news/article.js'
import { extractFacts } from '../src/libs/news/facts.js'
import { newsGet } from '../src/libs/news/http.js'
import { pinnedFetch } from '../src/libs/news/pinnedFetch.js'
import { isPublicAddress } from '../src/libs/news/publicHost.js'
import { safeMarkup } from '../src/libs/news/safeMarkup.js'

const SIZE = 1.5 * 1024 * 1024
const filled = (unit: string, size = SIZE) =>
  `<div class="meat">${unit.repeat(Math.ceil(size / unit.length))}`.slice(
    0,
    size
  )

const extract = (page: string) => {
  const started = performance.now()
  const { html } = parseArticle('ann', page)
  extractFacts({
    title: "'Foo' Anime Reveals Trailer",
    html,
    publishedAt: null,
    language: 'en',
  })
  return performance.now() - started
}

describe('news: hostile markup', () => {
  test.each([
    '<font size=1>x</p>',
    '<p></b>',
    '<b x="<">y</p>',
    '<font id=a>x<p>',
    '<i><p></i>',
    '<a href="',
    '<!--',
    '<script>',
  ])('%s at the size limit never throws and takes under 1 s', (unit) => {
    expect(extract(filled(unit))).toBeLessThan(1000)
    expect(extract(filled(unit, 200_000))).toBeLessThan(1000)
  })

  test.each([
    ['script', '<script>', '</script'],
    ['style', '<style>', '</style '],
    ['comment', '<!--', '-- <!--'],
    ['CDATA', '<![CDATA[', ']] <![CDATA['],
    ['open quote', '<a href="', "<a b='"],
    ['unclosed tag', '<a ', '<b c=d '],
  ])('%s never closed stays linear', (_, head, unit) => {
    const started = performance.now()
    safeMarkup(head + unit.repeat(Math.ceil(SIZE / unit.length)))
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('ordinary markup keeps its text and links', () => {
    const { html } = parseArticle(
      'ann',
      `<div class="meat"><p>One <b>two</p><p>Three <a href='/x?a=1&amp;b=2'>four</a> 5 < 6</p></div>`
    )
    expect(html).toContain(
      '<p>Three <a href="/x?a=1&amp;b=2">four</a> 5 &lt; 6</p>'
    )
  })
})

const servers: { stop: (now: boolean) => void }[] = []
const serve = (fetch: (req: Request) => Response, tls?: object) => {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch,
    ...(tls && { tls }),
  })
  servers.push(server)
  return server.port
}
afterAll(() => servers.forEach((s) => s.stop(true)))

const local = pinnedFetch(
  async () => ['127.0.0.1'],
  () => true
)

describe('news: hostile servers', () => {
  test('the connection goes to the checked address, with the host name', async () => {
    const port = serve((req) => new Response(req.headers.get('host')))
    const url = `http://news.test:${port}/a`
    const res = await newsGet(url, { source: url, fetch: local })
    expect(res.text).toBe(`news.test:${port}`)
  })

  test('over TLS the certificate must be the host name', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'news-tls-'))
    const [key, cert] = [join(dir, 'key'), join(dir, 'cert')]
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-keyout',
        key,
        '-out',
        cert,
        '-subj',
        '/CN=news.test',
        '-addext',
        'subjectAltName=DNS:news.test',
      ],
      { stdio: 'ignore' }
    )
    const ca = readFileSync(cert, 'utf8')
    const port = serve(() => new Response('ok'), {
      key: readFileSync(key, 'utf8'),
      cert: ca,
    })
    rmSync(dir, { recursive: true })
    const get = (host: string) =>
      local(`https://${host}:${port}/`, { tls: { ca } } as RequestInit)
    expect(await (await get('news.test')).text()).toBe('ok')
    await expect(get('other.test')).rejects.toThrow()
  })

  test.each(['10.0.0.1', '2002:a00:1::1', '2001:0:1::1', '2400:1::5efe:a00:1'])(
    'a name that resolves to %s is never connected to',
    async (address) => {
      expect(isPublicAddress(address)).toBe(false)
      const fetch = pinnedFetch(async () => [address])
      await expect(fetch('https://news.test/a', {})).rejects.toThrow('address')
    }
  )

  test('an endless body stops at the size limit', async () => {
    const port = serve(
      () =>
        new Response(
          new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(65536)) })
        )
    )
    const url = `http://news.test:${port}/a`
    await expect(
      newsGet(url, { source: url, fetch: local, maxBytes: SIZE })
    ).rejects.toThrow('bytes')
  })

  test('every redirect is checked: robots, downgrade and credentials', async () => {
    const source = 'https://news.test/'
    const to = (location: string) => {
      const asked: string[] = []
      const fetch = async (url: string) => {
        asked.push(url)
        return url.endsWith('/a')
          ? new Response('', { status: 302, headers: { location } })
          : new Response('body')
      }
      const got = newsGet(`${source}a`, {
        source,
        fetch,
        allow: (url) => !url.includes('/private'),
      })
      return { got, asked }
    }
    for (const location of [
      '/private',
      'http://news.test/b',
      'https://u:p@news.test/b',
    ]) {
      const { got, asked } = to(location)
      await expect(got).rejects.toThrow()
      expect(asked).toHaveLength(1)
    }
    expect((await to('/b').got).text).toBe('body')
  })
})
