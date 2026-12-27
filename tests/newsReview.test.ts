/** Correcciones de la revisión independiente. */
import { describe, expect, test } from 'bun:test'
import { mentionsIn } from '../src/libs/news/dates.js'
import { extractFacts } from '../src/libs/news/facts.js'
import { newsFeed } from '../src/libs/news/feeds.js'
import { newsGet } from '../src/libs/news/http.js'
import { matchTitle } from '../src/libs/news/match.js'
import { robotsAllows } from '../src/libs/news/robots.js'
import { parseFeed } from '../src/libs/news/rss.js'
import { textLines } from '../src/libs/news/text.js'
import { buildIndex } from '../src/libs/news/titles.js'
import { fetchNewsFeed } from '../src/services/news.js'
import type { ScrapingTask } from '../src/types/index.js'
import { item, readOf, row, rss } from './newsFixtures.js'

const ann = newsFeed('ann')!
const day = new Date('2026-12-26T10:00:00Z')
const robots = { fetchedAt: Date.now(), body: '' }
const task = (feed: string, extra = {}) =>
  ({
    id: 1,
    attempts: 1,
    maxAttempts: 3,
    payload: { feed, robots },
    ...extra,
  }) as unknown as ScrapingTask
const reply = (status: number, body = '', headers = {}) => {
  const response = () => new Response(body, { status, headers })
  return async () => response()
}
const ms = (run: () => unknown) => {
  const start = performance.now()
  run()
  return performance.now() - start
}

describe('news: fallos transitorios', () => {
  test('503 y 429 se reintentan, con Retry-After y texto que se re-encola', async () => {
    for (const status of [503, 429]) {
      const error = await newsGet(ann.url, {
        source: ann.url,
        fetch: reply(status, '', { 'retry-after': '90' }),
      }).catch((e) => e)
      expect(error).toMatchObject({ retryable: true, retryAfterMs: 90_000 })
      expect(error.message).toMatch(/fetch failed|rate.?limit/i)
    }
  })

  test('guarda lo leído y falla con el Retry-After de la página', async () => {
    const [one, two] = ['1', '2'].map(
      (n) => `https://www.animenewsnetwork.com/news/${n}`
    )
    const fetch = async (url: string) =>
      url === ann.url
        ? new Response(rss(item(one!, 'A') + item(two!, 'B')))
        : url === one
          ? new Response('<div class="meat"></div>')
          : new Response('', { status: 503, headers: { 'retry-after': '60' } })
    const saved: string[] = []
    const deps = {
      fetch,
      sleep: async () => {},
      known: async () => new Set<string>(),
      ready: async () => true,
      isPublic: async () => true,
      save: async (raw: { entries: { title: string }[] }) => {
        saved.push(...raw.entries.map((e) => e.title))
      },
    }
    await expect(
      fetchNewsFeed(task('ann'), undefined, deps)
    ).rejects.toMatchObject({ retryAfterMs: 60_000 })
    expect(saved).toEqual(['A'])
    // En el último intento no muere: sigue sin lo que faltó.
    const last = await fetchNewsFeed(
      task('ann', { attempts: 3 }),
      undefined,
      deps
    )
    expect(last!.entries).toHaveLength(1)
  })
})

describe('news: enlaces de obras derivadas', () => {
  const index = buildIndex([
    row(1, ['Chainsaw Man']),
    row(2, ['Made in Abyss']),
    row(3, ['Naruto'], { type: 'manga' }),
    row(4, ['Solo Leveling']),
    row(5, ['Look Back']),
    row(6, ['Frieren'], { type: 'manga' }),
    row(7, ['Jujutsu Kaisen The Movie']),
    row(8, ['Frieren 2nd Season']),
  ])

  test.each([
    ['Chainsaw Man Sequel Anime Announced', 'anime:1'],
    ['Made in Abyss Sequel Film Trilogy', 'anime:2'],
    ['Naruto Spin-off Manga Ends', 'manga:3'],
    ['Naruto Spin-offs Manga Announced', 'manga:3'],
    ['Look Back Live-Action Film Trailer', 'anime:5'],
    ['Chainsaw Man Anime Gets New Season', 'anime:1'],
    ['Chainsaw Man Remake Anime Revealed', 'anime:1'],
    ['New Manga Similar to Solo Leveling Manga', 'anime:4'],
  ])('%s: solo candidato', (title, original) => {
    const found = matchTitle(title, index)
    expect(found.links).toEqual([])
    expect(found.candidates).toContain(original)
  })

  test('"Naruto Spin-Off: …" del catálogo no hace exacto "Naruto Spin-off"', () => {
    const spin = row(9, ['Naruto Spin-Off: Rock Lee & His Ninja Pals'])
    const both = buildIndex([row(3, ['Naruto'], { type: 'manga' }), spin])
    const found = matchTitle('Naruto Spin-off Manga Ends', both)
    expect(found.links).toEqual([])
    expect(found.candidates).toContain('manga:3')
  })

  test.each([
    '5 Anime Like Solo Leveling',
    'Top 10 Chainsaw Man Anime Fights',
    'Solo Leveling and 9 More Anime Sequels to Watch',
    'Los diez mejores anime como Naruto',
  ])('%s: una lista no enlaza', (title) => {
    expect(matchTitle(title, index).links).toEqual([])
  })

  test('la entrada exacta del catálogo sí enlaza', () => {
    const ids = (t: string) => matchTitle(t, index).links.map((l) => l.id)
    expect(ids('Jujutsu Kaisen The Movie Trailer')).toEqual([7])
    expect(ids('Frieren 2nd Season Anime Gets New Season Key Visual')).toEqual([
      8,
    ])
  })
})

describe('news: entradas hostiles', () => {
  test('320 KB de `<br ` en menos de 100 ms', () => {
    const html = '<br '.repeat(80_000)
    expect(ms(() => textLines(html))).toBeLessThan(100)
    expect(
      ms(() =>
        extractFacts({ title: 't', html, publishedAt: day, language: 'en' })
      )
    ).toBeLessThan(100)
  })

  test('anidamiento profundo no revienta la pila', () => {
    const html = `${'<div>'.repeat(15_000)}x`
    expect(textLines(html).join('')).toContain('x')
    const xml = rss(item(`${new URL(ann.url).origin}/a`, 't', html))
    expect(parseFeed(xml, ann)).toHaveLength(1)
  })

  test('etiquetas sin cerrar en medio no son cuadráticas', () => {
    const html = `<${'a'.repeat(90_000)}<b>x</b>`
    expect(ms(() => textLines(html))).toBeLessThan(100)
  })

  test('un patrón de robots lleno de comodines en menos de 100 ms', () => {
    const body = `User-agent: *\nDisallow: /${'*a'.repeat(200)}*b$\n`
    const url = `https://a.test/${'a'.repeat(3000)}`
    expect(ms(() => robotsAllows(body, url))).toBeLessThan(100)
    expect(robotsAllows('User-agent: *\nDisallow: /a*/c$', `${url}/c`)).toBe(
      false
    )
  })

  test('una fecha imposible no es un dato', () => {
    expect(mentionsIn('Opens February 31, 2027', day)).toEqual([])
    const bad = item(`${new URL(ann.url).origin}/a`, 't').replace(
      /<pubDate>.*<\/pubDate>/,
      '<pubDate>Wed, 31 Feb 2027 10:00:00 GMT</pubDate>'
    )
    expect(parseFeed(rss(bad), ann)[0]!.publishedAt?.getTime()).toBeNaN()
  })

  test('cast y staff solo de etiquetas conocidas o su lista', () => {
    const facts = extractFacts({
      title: 't',
      html: `Remember: This Is Over<br>Verdict: Watch It Now<br>
        Voice Cast:<br>Alice: Jane Roe<br>${'B'.repeat(90)}: John Doe<br>
        He said: more.<br>Later: Some Words<br>Director: John Doe<br>`,
      publishedAt: day,
      language: 'en',
    })
    expect(readOf(facts, 'cast')).toEqual(['Alice: Jane Roe'])
    expect(readOf(facts, 'staff')).toEqual(['Director: John Doe'])
  })
})

describe('news: robots, muros e interruptores', () => {
  test('Crawl-delay mayor de 30 s salta la fuente', async () => {
    const calls: string[] = []
    const result = await fetchNewsFeed(
      task('ann', {
        payload: {
          feed: 'ann',
          robots: { ...robots, body: 'User-agent: *\nCrawl-delay: 31' },
        },
      }),
      undefined,
      {
        ready: async () => true,
        fetch: async (url) => {
          calls.push(url)
          return new Response('')
        },
      }
    )
    expect(result).toBeNull()
    expect(calls).toEqual([])
  })

  test('un feed que dice "Just a Moment" no es un challenge', async () => {
    const feed = rss(item(`${new URL(ann.url).origin}/a`, 'Just a Moment'))
    const res = await newsGet(ann.url, {
      source: ann.url,
      fetch: reply(200, feed),
    })
    expect(res.text).toBe(feed)
    const wall = '<!DOCTYPE html><title>Just a moment...</title>'
    await expect(
      newsGet(ann.url, { source: ann.url, fetch: reply(200, wall) })
    ).rejects.toMatchObject({ kind: 'blocked' })
    await expect(
      newsGet(ann.url, {
        source: ann.url,
        fetch: reply(503, wall, { 'cf-mitigated': 'challenge' }),
      })
    ).rejects.toMatchObject({ kind: 'blocked' })
  })

  test('NEWS=off no hace nada', async () => {
    process.env.NEWS = 'off'
    const calls: string[] = []
    const result = await fetchNewsFeed(task('ann'), undefined, {
      fetch: async (url) => {
        calls.push(url)
        return new Response('')
      },
    })
    delete process.env.NEWS
    expect([result, calls]).toEqual([null, []])
  })
})
