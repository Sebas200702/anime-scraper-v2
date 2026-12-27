/** Failures of the first real trial, with invented sentences. */
import { describe, expect, test } from 'bun:test'
import { extractFacts } from '../src/libs/news/facts.js'
import { sameStory } from '../src/libs/news/group.js'
import { namesEntry } from '../src/libs/news/season.js'
import { designator } from '../src/libs/news/titles.js'
import type { NewsEvent, NewsStoryType } from '../src/types/news.js'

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
      ['new-season', 'premiere'],
      'Gattai-shin Series',
      '2',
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
