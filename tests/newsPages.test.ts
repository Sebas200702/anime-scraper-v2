/** Article pages and the facts read from them; every sentence is invented. */
import { describe, expect, test } from 'bun:test'
import { parseArticle } from '../src/libs/news/article.js'
import { extractFacts } from '../src/libs/news/facts.js'
import { newsFeed, newsFeeds } from '../src/libs/news/feeds.js'
import { isPublicAddress } from '../src/libs/news/publicHost.js'
import { fetchNewsFeed } from '../src/services/news.js'
import type { ScrapingTask } from '../src/types/index.js'
import { item, readOf, rss } from './newsFixtures.js'

const day = new Date('2026-12-27T10:00:00Z')
const read = (title: string, html: string, language = 'en') =>
  extractFacts({ title, html, publishedAt: day, language })

const ann = newsFeed('ann')!
const page = 'https://www.animenewsnetwork.com/news/a'
const task = { id: 1, payload: { feed: 'ann' } } as unknown as ScrapingTask

const run = async (pageResponse: () => Response, robots = '') => {
  const calls: string[] = []
  const routes: Record<string, () => Response> = {
    'https://www.animenewsnetwork.com/robots.txt': () => new Response(robots),
    [ann.url]: () =>
      new Response(rss(item(page, 'A') + item(`${page}2`, 'B')), {
        headers: { etag: '"a"' },
      }),
    [page]: pageResponse,
    [`${page}2`]: pageResponse,
  }
  const fetch = async (url: string) => {
    calls.push(url)
    return (routes[url] ?? (() => new Response('', { status: 404 })))()
  }
  const raw = await fetchNewsFeed(task, undefined, {
    fetch,
    ready: async () => true,
    save: async () => {},
    sleep: async () => {},
    known: async () => new Set<string>(),
    isPublic: async () => true,
  })
  return { raw: raw!, pages: calls.filter((u) => u.startsWith(page)) }
}

describe('news: article pages', () => {
  test('MAL stays on its feed, the other three read pages', () => {
    const reading = newsFeeds().filter((f) => f.enabled && f.articlePages)
    expect(reading.map((f) => f.id)).toEqual([
      'ann',
      'animeCorner',
      'anmoSugoi',
    ])
  })

  test('a new story reads its page once', async () => {
    const { raw, pages } = await run(
      () => new Response('<div class="meat"><p>Body.</p></div>')
    )
    expect(pages).toEqual([page, `${page}2`])
    expect(raw.entries[0]!.html).toContain('Body.')
  })

  test.each([403, 401])(
    'a %i leaves the outlet on its feed',
    async (status) => {
      const { raw, pages } = await run(() => new Response('', { status }))
      expect(pages).toHaveLength(1)
      expect(raw.entries.map((e) => e.title)).toEqual(['A', 'B'])
      expect(raw.state.etag).toBe('"a"')
    }
  )

  test('robots.txt and NEWS_PAGES=off stop page reading', async () => {
    const ok = () => new Response('<div class="meat">x</div>')
    const robots = await run(ok, 'User-agent: *\nDisallow: /news/a')
    expect(robots.pages).toEqual([])
    process.env.NEWS_PAGES = 'off'
    const off = await run(ok)
    delete process.env.NEWS_PAGES
    expect(off.pages).toEqual([])
    expect(off.raw.entries).toHaveLength(2)
  })

  test('a redirect to another host is refused', async () => {
    const { raw, pages } = await run(
      () =>
        new Response('', {
          status: 302,
          headers: { location: 'https://elsewhere.test/a' },
        })
    )
    expect(pages).toEqual([page, `${page}2`])
    expect(raw.entries.every((e) => !e.enriched)).toBe(true)
  })

  test.each([
    ['127.0.0.1', false],
    ['10.1.2.3', false],
    ['172.20.0.1', false],
    ['192.168.1.1', false],
    ['169.254.169.254', false],
    ['::1', false],
    ['fd00::1', false],
    ['::ffff:127.0.0.1', false],
    ['8.8.8.8', true],
  ])('public address %s: %p', (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected)
  })

  test('only the article body, without related posts or scripts', () => {
    const html = `<nav>menu</nav><div class="entry-content"><p>Real.</p>
      <script>bad()</script><div class="ruby-table-contents">toc</div></div>
      <div class="ac-single-related">Other news</div>`
    const body = parseArticle('animeCorner', html).html
    expect(body).toContain('Real.')
    expect(body).not.toMatch(/bad|toc|Other news|menu/)
  })
})

describe('news: facts of a page', () => {
  test('studio, director, cast with character and native title', () => {
    const facts = read(
      "'Foo' Anime Reveals Trailer",
      `<p>Jun Sato (Bar Season 2) is directing the anime at PartsCraft, and more.</p>
       <p>The anime will star:</p>
       <p>Rin Ueda as Theo (center)</p>
       <p>Ken Abe as Hayden, the eldest son</p>
       <p>Other text.</p>
       <p>©Kuma・「踊る家族」製作委員会</p>`
    )
    expect(readOf(facts, 'studio')).toEqual(['PartsCraft'])
    expect(readOf(facts, 'staff')).toEqual(['Director: Jun Sato'])
    expect(readOf(facts, 'cast')).toEqual(['Theo: Rin Ueda', 'Hayden: Ken Abe'])
    expect(facts.nativeTitle).toBe('踊る家族')
  })

  test('credits of an earlier season are not the news', () => {
    const facts = read(
      "'Foo' Season 2 Announced",
      `<p>Jun Sato directed the first season at Old Studio.</p>
       <p>The first season cast includes:</p><p>Rin Ueda as Theo</p>
       <p>Netflix streamed the first season worldwide.</p>`
    )
    expect(readOf(facts, 'studio')).toEqual([])
    expect(facts.cast).toBeUndefined()
    expect(facts.background).toEqual(['cast|Theo: Rin Ueda'])
    expect(readOf(facts, 'streaming')).toEqual([])
  })

  test('streaming service with region', () => {
    const facts = read(
      "'Foo' Anime Reveals Trailer",
      '<p>Netflix will stream the anime worldwide.</p>'
    )
    expect(readOf(facts, 'streaming')).toEqual(['Netflix|worldwide'])
  })

  test('theme song with title and artist', () => {
    const facts = read(
      "'Foo' Anime Reveals Theme Song",
      '<p>Mei performs the opening theme song "Sky".</p>'
    )
    expect(facts.songs).toEqual(['Mei|Sky|opening'])
  })

  test('a time and its zone go with the date', () => {
    const facts = read(
      "'Foo' Anime Reveals Trailer",
      '<p>The anime will air on January 7, 2027 at 11:30 p.m. JST.</p>'
    )
    expect(readOf(facts, 'dated')).toEqual([
      'broadcast|2027-01-07|Foo|11:30 p.m. JST',
    ])
  })

  test('two different videos are no official video', () => {
    const video = (id: string) =>
      `<iframe src="https://www.youtube.com/embed/${id}"></iframe>`
    const facts = read('Foo Anime', video('aaaaaaaaaaa') + video('bbbbbbbbbbb'))
    expect(readOf(facts, 'trailerUrl')).toEqual([])
  })

  test('a licence by a publisher and studio business are events', () => {
    const licence = read('Seven Seas Licenses Foo Bar Manga', '')
    expect(licence).toMatchObject({
      events: ['license'],
      eventWork: 'Foo Bar',
      licensor: 'Seven Seas',
    })
    const business = read('Studio Foo Establishes New Subsidiary', '')
    expect(business).toMatchObject({
      events: ['business'],
      eventWork: 'Studio Foo',
    })
  })
})

/** Forms that read wrong in the replay, with invented names. */
describe('news: what a page must not say', () => {
  const dated = (html: string, title = "'Foo' Anime Reveals Trailer") =>
    readOf(read(title, html), 'dated')

  test('a list of stations does not hide the premiere; one start date', () => {
    expect(
      dated(
        '<p>The anime will debut on MBS, CBC, and BS-TBS on January 8, 2027.</p>' +
          '<p>The anime will air on AT-X on January 10, 2027.</p>'
      )
    ).toEqual(['premiere|2027-01-08|Foo'])
  })

  test('two sentences glued by the page are two', () => {
    expect(
      dated(
        '<p>It ships to New Zealand.The anime will debut on January 8, 2027.</p>'
      )
    ).toEqual(['premiere|2027-01-08|Foo'])
  })

  test('an airtime past midnight is the next day in Japan', () => {
    expect(
      dated(`<p>The anime will premiere on BS11 on January 7, 2027 at 24:30
        (effectively, January 8 at 12:30 a.m.).</p>`)
    ).toEqual(['premiere|2027-01-08|Foo'])
    expect(
      dated('<p>The anime will premiere on December 31 at 25:00 JST.</p>')
    ).toEqual(['premiere|--01-01|Foo|1:00 a.m. JST'])
  })

  test('a volume of another manga is not dated as this one', () => {
    expect(
      dated(
        '<p>Pop licensed the manga and will release the first volume on March 9.</p>',
        'Jun Ko Launches New Foo Manga'
      )
    ).toEqual([])
  })

  test('where an old season streamed is no plan', () => {
    const facts = read(
      "'Foo' Anime Gets 3rd Season",
      `<p>The anime first debuted on the ABEMA streaming service.</p>
       <p>The anime streamed on Crunchyroll.</p>`
    )
    expect(readOf(facts, 'streaming')).toEqual([])
  })

  test('a theme song "by" its artist', () => {
    const facts = read(
      "'Foo' Anime Video Previews Theme Songs",
      '<p>The video previews the ending theme song "Sky" (Sora) by Mei Ito.</p>'
    )
    expect(facts.songs).toEqual(['Mei Ito|Sky|ending'])
  })

  test('a title cut at its bracket, and never a whole clause', () => {
    const name = (html: string) =>
      read('Jun Ko Launches New Foo Manga', html).eventName
    expect(name('<p>It will be titled Bar Baz (Foo Side).</p>')).toBe('Bar Baz')
    expect(
      name('<p>It will be titled Foo on the platform on December 28.</p>')
    ).toBeUndefined()
  })

  test('a studio with a slash keeps its whole name', () => {
    const facts = read(
      "'Foo' Anime Reveals Trailer",
      '<p>Jun Sato is directing the anime at Aa Infos/Bb Studio.</p>'
    )
    expect(readOf(facts, 'studio')).toEqual(['Aa Infos/Bb Studio'])
  })
})
