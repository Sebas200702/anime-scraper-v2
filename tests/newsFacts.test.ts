/** Failures of the first real trial, with invented sentences. */
import { describe, expect, test } from 'bun:test'
import { extractFacts } from '../src/libs/news/facts.js'
import { sameStory } from '../src/libs/news/group.js'
import { namesEntry } from '../src/libs/news/season.js'
import { designator } from '../src/libs/news/titles.js'
import { linksFor } from '../src/repositories/news/links.js'
import { worksOf } from '../src/repositories/news/stories.js'
import type { Tx } from '../src/repositories/news/tx.js'
import type {
  MalRef,
  NewsEvent,
  NewsItem,
  NewsStoryType,
} from '../src/types/news.js'

const day = new Date('2026-12-26T10:00:00Z')
const read = (title: string, html = '') =>
  extractFacts({ title, html, publishedAt: day, language: 'en' })
const dated = (title: string, html: string) => read(title, html).dated ?? []

describe('news: dates with their meaning', () => {
  test('a volume is never a premiere', () => {
    const html = `<p>The second season is scheduled to premiere in 2027.</p>
      <p>The ninth volume is scheduled to be released on January 5, 2027.</p>`
    expect(dated("'Foo' Season 2 Announced for 2027", html)).toEqual([
      'premiere|2027|Foo season 2',
    ])
  })

  test('a book shipment dates no trailer; the announcement does', () => {
    const html = `<p>The third season was announced on Wednesday, December 23.</p>
      <p>The publisher shipped the sixth volume on April 28.</p>`
    expect(dated("'Foo' Third Season in Production", html)).toEqual([
      'announcement|--12-23|Foo season 3',
    ])
  })

  test.each([
    'Tickets for the event go on sale on January 9, 2027.',
    'The anime campaign starts on January 9, 2027.',
    'The first season premiered on April 10, 2027.',
    'Bar season 4 premieres in October 2027.',
    'The studio has 200 people since April 2027.',
  ])('dropped: %s', (sentence) => {
    expect(dated('Foo Anime Gets 3rd Season', `<p>${sentence}</p>`)).toEqual([])
  })

  test('no year is guessed; "next year" fixes it', () => {
    const at = (html: string) => dated('Foo Anime Reveals Trailer', html)
    expect(at('<p>The anime premieres on April 10.</p>')).toEqual([
      'premiere|--04-10|Foo',
    ])
    expect(at('<p>The anime premieres in April next year.</p>')).toEqual([
      'premiere|2027-04|Foo',
    ])
  })

  test('each date has its role', () => {
    const html = `<p>A special event for the anime is set for July 11, 2027.</p>
      <p>The film opens in Japanese theaters on April 16, 2027.</p>
      <p>The anime will air on January 7, 2027.</p>
      <p>The series will stream on Netflix from January 8, 2027.</p>`
    expect(dated('Foo Anime Reveals Trailer', html)).toEqual([
      'event|2027-07-11|Foo',
      'film|2027-04-16|Foo',
      'broadcast|2027-01-07|Foo',
      'stream|2027-01-08|Foo',
    ])
  })

  test('what already ran in a magazine is no date', () => {
    const html =
      '<p>The manga moved to another magazine in December that year.</p>'
    expect(dated("Manga 'Foo' Ends in Next Chapter", html)).toEqual([])
  })

  test('the headline dates too', () => {
    expect(
      dated('Foo Anime Reveals First Trailer, April 2027 Premiere', '')
    ).toEqual(['premiere|2027-04|Foo'])
  })
})

describe('news: the event', () => {
  test.each<[string, NewsEvent[], string, string?]>([
    [
      'Blue Box Anime Gets 3rd Season, Confirms 2 New Cast Members',
      ['new-season', 'cast'],
      'Blue Box',
      '3',
    ],
    [
      "'Black Clover' Final Season in Production",
      ['new-season'],
      'Black Clover',
      'final',
    ],
    [
      'Blue Box confirma su temporada 3 y dos nuevos seiyuu',
      ['new-season', 'cast'],
      'Blue Box',
      '3',
    ],
    [
      "'Gattai-shin Series' Announces Second Installment for 2027",
      ['new-anime', 'premiere'],
      'Gattai-shin Series',
      undefined,
    ],
    [
      "Spin-off Manga 'Chou Kaguya Meshi!' Gets Anime Adaptation",
      ['new-anime'],
      'Chou Kaguya Meshi!',
      undefined,
    ],
    [
      "Manga 'Shikanoko' Ends in Next Chapter",
      ['ending'],
      'Shikanoko',
      undefined,
    ],
    [
      'Bocchi the Rock! Gets New Spinoff Manga',
      ['new-manga'],
      'Bocchi the Rock!',
      undefined,
    ],
    [
      'Gundam RG XARX-ZERO Reveals Second Trailer Ahead of April 2027 Premiere',
      ['trailer'],
      'Gundam RG XARX-ZERO',
      undefined,
    ],
    [
      "Additional Cast for 'Spirit Circle' Announced",
      ['cast'],
      'Spirit Circle',
      undefined,
    ],
    [
      'Horror Manga Creator Jane Roe Dies at 80',
      ['death'],
      'Jane Roe',
      undefined,
    ],
  ])('%s', (title, events, work, season) => {
    const facts = read(title)
    expect(facts.events).toEqual(events)
    expect(facts.eventWork).toBe(work)
    expect(facts.eventSeason).toBe(season)
  })

  test.each([
    'Black Clover Season 2 Releases Finale Scene',
    'Sakamoto Days and 9 More Anime Sequels to Watch in Winter 2027',
    'Ghibli Park to Expand With a New Area',
  ])('no event: %s', (title) => {
    expect(read(title).events).toBeUndefined()
  })

  test('"Film\'s team" and "Cast Event" are no film and no cast', () => {
    expect(read("Foo Gets Anime Adaptation by Film's Team").events).toEqual([
      'new-anime',
    ])
    expect(
      read('Foo Season 2 Announced, Special Cast Event Set').events
    ).toEqual(['new-season'])
  })

  test('the new title comes from the body; the announcer when named', () => {
    const facts = read(
      "Foo Bar Season 4's New Teaser Announces Title",
      `<p>The video says the fourth season will have the title Foo Bar F.</p>
       <p>Good Smile Company announced on Thursday that it returns.</p>`
    )
    expect(facts).toMatchObject({
      events: ['new-title', 'trailer'],
      eventName: 'Foo Bar F',
      eventSeason: '4',
      announcedBy: 'Good Smile Company',
    })
  })

  test('an outlet announces nothing', () => {
    const facts = read(
      'Foo Anime Gets 2nd Season',
      '<p>MyAnimeList announced on Monday that it returns.</p>'
    )
    expect(facts.announcedBy).toBeUndefined()
  })

  test('never stores a sentence of the source', () => {
    const facts = read(
      'Foo Anime Gets 2nd Season',
      '<p>The second season will premiere in April 2027 after a long wait.</p>'
    )
    expect(JSON.stringify(facts)).not.toContain('long wait')
  })
})

describe("news: the headline's season", () => {
  test('ordinals in words', () => {
    expect(designator('Foo Third Season')).toBe('3')
  })

  test('never falls back to an earlier season', () => {
    const third = namesEntry("'Foo' Season 3 Announced")
    expect([third(['Foo']), third(['Foo 2nd Season'])]).toEqual([false, false])
    expect(third(['Foo 3rd Season'])).toBe(true)
  })

  test('a franchise is not enough for a new part', () => {
    const next = namesEntry("New 'Foo' Anime 'Archetype' Announced for 2027")
    expect(next(['Foo: Xtreme Xecutor'])).toBe(false)
    expect(next(['Foo: Archetype'])).toBe(true)
  })
})

describe('news: one event, one story', () => {
  const signal = (
    sourceId: string,
    title: string,
    work: string,
    extra = {}
  ) => {
    const facts = read(title)
    return {
      sourceId,
      title,
      type: 'other' as NewsStoryType,
      entities: [] as string[],
      events: facts.events as NewsEvent[],
      season: facts.eventSeason as string | undefined,
      works: [work],
      ...extra,
    }
  }
  const ann = signal('ann', 'Blue Box Anime Gets 3rd Season', 'blue box')

  test('one event across outlets, type `other` too', () => {
    const other = signal('corner', 'Blue Box Season 3 Announced', 'blue box')
    expect(sameStory(ann, other)).toBeGreaterThan(0)
    const ends = (id: string, title: string) =>
      signal(id, title, 'x', { entities: ['manga:1'] })
    expect(
      sameStory(
        ends('ann', 'My Deer Friend Nokotan Manga Ends in Next Chapter'),
        ends('mal', "Manga 'Shikanoko' Ends in Next Chapter")
      )
    ).toBeGreaterThan(0)
  })

  test('different events or seasons stay apart', () => {
    const trailer = signal('mal', 'Blue Box Anime Reveals Trailer', 'blue box')
    expect(sameStory(ann, trailer)).toBe(0)
    const fourth = signal('mal', 'Blue Box Season 4 Announced', 'blue box')
    expect(sameStory(ann, fourth)).toBe(0)
  })
})

describe('news: a start date needs a link to the anime itself', () => {
  const starts = /^(premiere|broadcast|film|stream)\|/
  test.each([
    'An exhibition for the anime opens on May 3, 2027.',
    'A pop-up shop for the series opens on April 10, 2027.',
    'The official website for the anime will launch on April 1, 2027.',
    'The official website of the anime opens on April 1, 2027.',
    'Auditions for the anime start on April 5, 2027.',
    'The opening theme song debuts on April 6, 2027.',
    "The anime's theme song will stream on April 6, 2027.",
    'The anime game launches and starts service on May 9, 2027.',
    "The anime's debut has been delayed from April 2027.",
    'The new single for the anime will premiere on June 2, 2027.',
    'A collaboration cafe with the series begins on June 2, 2027.',
    'A stage play of the anime opens on June 4, 2027.',
    'The studio will open a new office in April 2027.',
    'Its opening night screening is set for April 2027.',
    'The smartphone title based on the anime debuts in summer 2027.',
    'The voice actors of the anime start a radio show on April 2, 2027.',
    'The anime cast will appear as the convention opens on July 2, 2027.',
    'The series is popular, and a museum opens on July 3, 2027.',
    'A livestream about the anime will air on March 3, 2027.',
    'The anime merchandise line debuts on March 4, 2027.',
  ])('no start date: %s', (sentence) => {
    const found = dated('Foo Anime Reveals Trailer', `<p>${sentence}</p>`)
    expect(found.filter((f) => starts.test(f))).toEqual([])
  })

  test.each<[string, string]>([
    ['The anime will premiere on April 10, 2027.', 'premiere|2027-04-10|Foo'],
    [
      'The official website announced on Friday that the anime will debut in April 2027.',
      'premiere|2027-04|Foo',
    ],
    ['Foo will premiere on Tokyo MX on January 7.', 'premiere|--01-07|Foo'],
    [
      'Crunchyroll will stream the series from April 2027.',
      'stream|2027-04|Foo',
    ],
    [
      'The film opens in Japanese theaters on April 16, 2027.',
      'film|2027-04-16|Foo',
    ],
    [
      'On April 10, 2027, the series will start airing.',
      'premiere|2027-04-10|Foo',
    ],
    [
      'The premiere of the anime is set for April 2027.',
      'premiere|2027-04|Foo',
    ],
    [
      "The television anime of Jane Roe's Foo manga will receive a second season in 2027.",
      'premiere|2027|Foo season 2',
    ],
  ])('%s', (sentence, fact) => {
    const title = fact.endsWith('season 2')
      ? 'Foo Anime Gets 2nd Season'
      : 'Foo Anime Reveals Trailer'
    expect(dated(title, `<p>${sentence}</p>`)).toEqual([fact])
  })
})

describe('news: second batch', () => {
  test('an installment, project, part or cour is no season', () => {
    for (const title of [
      "'Foo Series' Announces Second Installment for 2027",
      'Foo Series Gets 2nd TV Anime in 2027',
    ]) {
      const facts = read(title)
      expect(facts.events).toEqual(['new-anime', 'premiere'])
      expect(facts.eventSeason).toBeUndefined()
    }
    expect(read('Foo Anime Reveals Part 2 Trailer').eventSeason).toBeUndefined()
  })

  test('a new title written before its season', () => {
    const facts = read(
      'Foo Bar Season 4 Teaser Trailer and Title Revealed',
      '<p>Foo Bar F (Season 4) revealed a teaser trailer.</p>'
    )
    expect(facts.eventName).toBe('Foo Bar F')
  })

  test('a numbered video and a closing magazine are events', () => {
    expect(read("Foo's Bar Anime Posts 3rd Video").events).toEqual(['trailer'])
    expect(read('Foo Kids! Magazine Ceases Publication')).toMatchObject({
      events: ['ending'],
      eventWork: 'Foo Kids!',
    })
  })

  test('the song and the artist, from headline or body', () => {
    expect(
      read("Foo Anime's New Video Unveils Mono no Bar's Ending Song").songs
    ).toEqual(['Mono no Bar||ending'])
    expect(
      read(
        'Foo Anime Video Previews Theme Songs',
        '<p>Sou performs "Dear You" opening song, SILENT SIREN perform "Aim" ending song.</p>'
      ).songs
    ).toEqual(['Sou|Dear You|opening', 'SILENT SIREN|Aim|ending'])
  })

  test('says when the source names no song and no artist', () => {
    const facts = read('Foo Anime Video Previews Theme Song')
    expect(facts.unnamedSongs).toBe(true)
    expect(
      read('Foo Anime Video Previews Theme Song', '<p>Sung by Ai.</p>')
        .unnamedSongs
    ).toBeUndefined()
  })

  test('other names of the work join one story', () => {
    const story = (sourceId: string, title: string, html: string) => {
      const facts = read(title, html)
      const work = String(facts.eventWork)
      const aliases = (facts.eventAliases ?? []) as string[]
      return {
        sourceId,
        title,
        type: 'other' as NewsStoryType,
        entities: [] as string[],
        events: facts.events as NewsEvent[],
        season: facts.eventSeason as string | undefined,
        works: [work, ...aliases].map((w) => worksOf(w, new Map())[0]!),
      }
    }
    const mal = story(
      'mal',
      "'Gattai-shin Series' Announces Second Installment for 2027",
      '<p>The second installment of Gattai-shin Series ( The God of Combined Series ) is set.</p>'
    )
    const ann = story(
      'ann',
      "Good Smile Company's The God of Combined Series Gets 2nd TV Anime in 2027",
      ''
    )
    expect(sameStory(mal, ann)).toBeGreaterThan(0)
    const corner = story(
      'corner',
      'Cosmic Princess Kaguya Spin-Off Manga Gets Anime Adaptation',
      '<p>Cosmic Princess Kaguya spin-off manga Cho Kaguya Meshi is getting an anime.</p>'
    )
    const other = story(
      'mal',
      "Spin-off Manga 'Chou Kaguya Meshi!' Gets Anime Adaptation",
      '<p>The staff of Kaguya-hime! ( Cosmic Princess Kaguya! ) return.</p>'
    )
    expect(sameStory(corner, other)).toBeGreaterThan(0)
    const film = story('ann', 'Cosmic Princess Kaguya! Spinoff Gets Anime', '')
    expect(sameStory(film, other)).toBeGreaterThan(0)
  })
})

describe('news: the main link has the medium of the event', () => {
  const tx = {
    execute: async () => ({
      rows: [{ is_adult: false, title: 'Bar no Foo', title_english: 'Foo' }],
    }),
  } as unknown as Tx
  const main = async (title: string, refs: MalRef[]) => {
    const item = { title, refs } as NewsItem
    const { links } = await linksFor(tx, item, new Map())
    return links.find((l) => l.isMain)?.type
  }
  const manga: MalRef = { type: 'manga', id: 1 }
  const anime: MalRef = { type: 'anime', id: 2 }

  test('a new anime of a webtoon links the anime first', async () => {
    const title = "Webtoon 'Foo' Gets TV Anime in Spring 2027"
    expect(await main(title, [manga, anime])).toBe('anime')
    expect(await main(title, [manga])).toBeUndefined()
  })

  test('manga news keeps the manga', async () => {
    expect(await main("Manga 'Foo' Ends in Next Chapter", [manga])).toBe(
      'manga'
    )
  })
})
