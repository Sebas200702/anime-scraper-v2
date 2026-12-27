import { describe, expect, test } from 'bun:test'
import { classify } from '../src/libs/news/classify.js'
import { extractDates } from '../src/libs/news/dates.js'
import { capFacts, extractFacts } from '../src/libs/news/facts.js'
import { sameStory } from '../src/libs/news/group.js'
import { matchTitle } from '../src/libs/news/match.js'
import { buildIndex } from '../src/libs/news/titles.js'
import type { NewsStoryType } from '../src/types/news.js'
import { row } from './newsFixtures.js'

const day = new Date('2026-12-26T10:00:00Z')

describe('news: tipo de historia', () => {
  test.each<[string, NewsStoryType]>([
    ['Manga Creator Jane Roe Dies at 80', 'obituary'],
    ['Interview: the director of Foo', 'interview'],
    ['Foo Volume 2 Review', 'other'],
    ['Foo Manga Passes 2 Million Copies in Circulation', 'industry'],
    ["'Foo' Anime Gets 'Final Season'", 'announcement'],
    ['Foo Anime Reveals New Trailer', 'trailer'],
    ['Foo Unveils Teaser Visual', 'announcement'],
    ['Foo Premieres in April 2027', 'date'],
    ['Foo Reveals Opening Theme Song', 'music'],
    ['Foo Adds Two to Cast', 'cast'],
    ['El remake de Foo llegará el 4 de febrero', 'date'],
    ['Fallece el creador de Foo', 'obituary'],
    ['Foo cosplay gathering', 'other'],
    ["I Lost My License Anime's New Video Previews Theme Song", 'music'],
    ['Seven Seas Licenses Foo Manga', 'industry'],
    ['Is Foo Really Ending After This Arc?', 'other'],
    ['Foo Anime Casts Jane Roe', 'cast'],
    ['Jane Roe Launches New Foo Manga', 'announcement'],
    ['Foo Season 2 Announced, Event Set for July 2027', 'announcement'],
    ['Foo and 9 More Sequels to Watch in Winter 2027', 'other'],
  ])('%s → %s', (title, type) => {
    expect(classify(title)).toBe(type)
  })
})

describe('news: hechos', () => {
  test('fechas con precisión; las pasadas son contexto', () => {
    expect(
      extractDates(
        'Opens January 9. Season in April 2027, then Fall 2027, 10 de marzo de 2027, in 2028. Aired in June 2023.',
        day
      )
    ).toEqual([
      { date: '2027-01-09', precision: 'day' },
      { date: '2027-04', precision: 'month' },
      { date: '2027-fall', precision: 'season' },
      { date: '2027-03-10', precision: 'day' },
      { date: '2028', precision: 'year' },
    ])
  })

  test('valores sueltos, nunca el texto de la fuente', () => {
    const facts = extractFacts({
      title: "'Foo' Season 2 Reveals Cast",
      html: `<p>This long sentence belongs to the source and must not be kept.</p>
        Cast<br>Alice: <a href="/p/1">Jane Roe</a> (<i>Bar</i>)<br>
        Director: John Doe<br>Source: Comic Site<br>
        <iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>
        <a href="https://show.test/?utm_source=a">Official website</a>`,
      publishedAt: day,
      language: 'en',
    })
    expect(facts).toEqual({
      language: 'en',
      titles: ['Foo'],
      cast: ['Alice: Jane Roe'],
      staff: ['Director: John Doe'],
      trailerUrl: 'https://www.youtube.com/watch?v=abcdefghijk',
      officialSite: 'https://show.test/',
    })
  })

  test('nunca pasa del tope de la columna', () => {
    const big = capFacts({ cast: Array(50).fill('x'.repeat(400)) })
    expect(Buffer.byteLength(JSON.stringify(big))).toBeLessThan(8192)
  })
})

describe('news: enlaces por título', () => {
  const index = buildIndex([
    row(1, ['Black Harbor']),
    row(2, ['Black Harbor 2nd Season']),
    row(3, ['Black Harbor'], { type: 'manga' }),
    row(4, ['Silent Orchard Path']),
    row(5, ['Silent Orchard']),
    row(6, ['Crimson Lantern Nights'], { isAdult: true }),
    row(7, ['Frontier']),
  ])
  const linked = (title: string) =>
    matchTitle(title, index).links.map((l) => `${l.type}:${l.id}`)

  test('gana el título más largo', () => {
    expect(linked('Silent Orchard Path Anime Gets Trailer')).toEqual([
      'anime:4',
    ])
  })

  test('varias temporadas: solo si el texto dice cuál', () => {
    expect(linked('Black Harbor Season 2 Reveals Trailer')).toEqual(['anime:2'])
    expect(linked('Black Harbor Season 3 Reveals Trailer')).toEqual([])
    const doubtful = matchTitle('Black Harbor Anime Reveals Trailer', index)
    expect(doubtful.links).toEqual([])
    expect(doubtful.candidates).toContain('anime:2')
    expect(linked('Black Harbor Manga Ends')).toEqual(['manga:3'])
  })

  test('nunca enlaza ni propone adultos', () => {
    expect(matchTitle('Crimson Lantern Nights Anime Announced', index)).toEqual(
      {
        links: [],
        candidates: [],
      }
    )
  })

  test('un sinónimo corto solo cuenta con contexto', () => {
    const noisy = buildIndex([
      row(8, ['Kare ga Inai'], { synonyms: ['Far Away'] }),
    ])
    expect(matchTitle('Foo Return Is Not Far Away', noisy).links).toEqual([])
    expect(matchTitle('Far Away Anime Gets Trailer', noisy).links).toHaveLength(
      1
    )
  })

  test('una palabra suelta necesita contexto', () => {
    expect(linked('Scientists Explore a New Frontier')).toEqual([])
    expect(linked('Frontier Anime Reveals Cast')).toEqual(['anime:7'])
  })
})

describe('news: agrupación', () => {
  const signal = (sourceId: string, title: string, extra = {}) => ({
    sourceId,
    title,
    type: 'trailer' as NewsStoryType,
    entities: ['anime:1'],
    ...extra,
  })
  const a = signal('ann', 'Foo Anime Reveals Trailer')

  test('misma obra y tipo, u otra fuente con titular casi igual', () => {
    expect(sameStory(a, signal('mal', 'New video for Foo'))).toBeGreaterThan(0)
    const x = signal('ann', 'Jane Roe Manga Creator Dies at 80', {
      entities: [],
      type: 'obituary',
    })
    expect(sameStory(x, { ...x, sourceId: 'mal' })).toBeGreaterThan(0)
  })

  test('ante la duda, separadas', () => {
    const other = [
      signal('ann', 'Foo Anime Reveals Trailer'),
      signal('mal', 'Foo Cast', { type: 'cast' }),
      signal('mal', 'Bar Anime Reveals Trailer', { entities: ['anime:2'] }),
      signal('mal', 'Foo Season 3 Trailer'),
      signal('mal', 'Foo ranking', { type: 'other', entities: [] }),
    ]
    const first = signal('ann', 'Foo Season 2 Anime Reveals Trailer')
    for (const b of other) expect(sameStory(first, b)).toBe(0)
  })
})
