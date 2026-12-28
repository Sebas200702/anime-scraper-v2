/** Second round of real drafts: whose work it is, and which entry. */
import { describe, expect, test } from 'bun:test'
import { eventsOf } from '../../src/libs/news/event.js'
import { extractFacts } from '../../src/libs/news/facts.js'
import { matchTitle } from '../../src/libs/news/match.js'
import { buildIndex } from '../../src/libs/news/titles.js'

const author = (title: string, text: string) =>
  JSON.stringify(
    extractFacts({
      title,
      html: `<p>${text}</p>`,
      language: 'en',
      publishedAt: new Date('2026-12-26T16:00:00Z'),
    })
  )

describe('the second round', () => {
  test('a maker of models is no author', () => {
    const title = "Arcanadea TV Anime's Main Promotional Video"
    expect(
      author(
        title,
        "The official website for the television anime of Kotobukiya's Arcanadea bishōjo plastic model series revealed a video."
      )
    ).not.toContain('author|')
    expect(
      author(
        title,
        "The official website for the television anime of Rei Abe's Arcanadea manga revealed a video."
      )
    ).toContain('author|Rei Abe')
  })

  test('shorts that get a broadcast are no new anime', () => {
    expect(
      eventsOf('Foo Web Anime Shorts Get TV Anime Run').events
    ).not.toContain('new-anime')
    expect(eventsOf('Foo Manga Gets TV Anime').events).toContain('new-anime')
  })

  test('a title of one word before "TV Anime" is a link', () => {
    const index = buildIndex([
      {
        type: 'anime',
        id: 1,
        titles: ['Arcanadea'],
        members: 30_000,
        isAdult: false,
      },
    ])
    const { links } = matchTitle(
      "Arcanadea TV Anime's Main Promotional Video Previews Theme Songs",
      index
    )
    expect(links).toEqual([
      { type: 'anime', id: 1, confidence: 0.75, isMain: true },
    ])
  })
})
