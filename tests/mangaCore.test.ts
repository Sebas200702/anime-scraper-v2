import { describe, expect, test } from 'bun:test'
import { parseChapterNumber } from '../src/libs/manga-providers/chapter-number.js'
import {
  filterChaptersByMetadata,
  normalizeChapters,
} from '../src/libs/manga-providers/normalize.js'
import {
  pickMangaMatch,
  selectSearchTitles,
} from '../src/libs/manga-providers/title-match.js'
import { TokenBucket } from '../src/libs/manga-providers/token-bucket.js'
import type { RawMangaChapter } from '../src/libs/manga-providers/types.js'

describe('parseChapterNumber', () => {
  test.each([
    ['232', '232'],
    ['10.5', '10.5'],
    ['10.50', '10.5'],
    ['010', '10'],
    ['Chapter 7', '7'],
    ['Cap. 12', '12'],
    ['Capítulo 100 : Título', '100'],
    ['Глава 15', '15'],
    ['第42話', '42'],
    ['第12.5话', '12.5'],
    ['7화', '7'],
    ['Chương 9', '9'],
    ['Bölüm 22', '22'],
    ['ตอนที่ 101', '101'],
    ['الفصل 8', '8'],
    ['Rozdział 3', '3'],
    ['0', '0'],
    ['3 VF', '3'],
  ])('%s -> %s', (label, expected) => {
    expect(parseChapterNumber(label)).toBe(expected)
  })

  test.each([
    'Special 3',
    'Vol. 2',
    'TAL 63.5',
    'Oneshot',
    '',
    '1.234',
    '9999999',
  ])('drops %p', (label) => {
    expect(parseChapterNumber(label)).toBeUndefined()
  })
})

describe('pickMangaMatch', () => {
  const candidates = [
    { ref: 'doujin', title: 'Chainsaw Man Doujin' },
    { ref: 'color', title: 'Chainsaw Man (Official Colored)' },
    { ref: 'spin', title: 'Solo Leveling: Ragnarok' },
    { ref: 'main', title: 'Chainsaw Man' },
    { ref: 'sl', title: 'Solo Leveling' },
  ]

  test('exact normalized title wins over variants', () => {
    expect(pickMangaMatch(candidates, ['chainsaw  man'])?.ref).toBe('main')
    expect(pickMangaMatch(candidates, ['Solo Leveling'])?.ref).toBe('sl')
  })

  test('matches synonyms and folds accents', () => {
    const list = [{ ref: 'a', title: 'Kaguya-sama: Love Is War' }]
    expect(pickMangaMatch(list, ['x', 'Kaguya sama love is war'])?.ref).toBe(
      'a'
    )
    expect(
      pickMangaMatch([{ ref: 'b', title: 'Pokémon' }], ['pokemon'])?.ref
    ).toBe('b')
  })

  test('rejects near matches and variants the lookup does not name', () => {
    expect(
      pickMangaMatch(candidates.slice(0, 3), ['Chainsaw Man'])
    ).toBeUndefined()
    expect(pickMangaMatch(candidates, ['Solo'])).toBeUndefined()
  })

  test('accepts a variant when the lookup itself names it', () => {
    const match = pickMangaMatch(candidates, [
      'Chainsaw Man (Official Colored)',
    ])
    expect(match?.ref).toBe('color')
  })

  test('strips harmless noise tags, folds × and apostrophes, rejects ambiguity unless year disambiguates', () => {
    expect(
      pickMangaMatch([{ ref: 'a', title: 'Chainsaw Man [Official]' }], [
        'Chainsaw Man',
      ])?.ref
    ).toBe('a')
    expect(
      pickMangaMatch([{ ref: 'hxh', title: 'Hunter × Hunter' }], [
        'Hunter x Hunter',
      ])?.ref
    ).toBe('hxh')
    expect(
      pickMangaMatch([{ ref: 'jj', title: "JoJo's Bizarre Adventure" }], [
        'JoJos Bizarre Adventure',
      ])?.ref
    ).toBe('jj')
    expect(
      pickMangaMatch(
        [
          { ref: 'old', title: 'Berserk', year: 1989 },
          { ref: 'new', title: 'Berserk', year: 2020 },
        ],
        ['Berserk']
      )
    ).toBeUndefined()
    expect(
      pickMangaMatch(
        [
          { ref: 'old', title: 'Berserk', year: 1989 },
          { ref: 'new', title: 'Berserk', year: 2020 },
        ],
        ['Berserk'],
        { year: 1989 }
      )?.ref
    ).toBe('old')
    expect(
      pickMangaMatch([{ ref: 'wrong', title: 'Berserk', year: 2020 }], ['Berserk'], {
        year: 1989,
      })
    ).toBeUndefined()
  })

  test('allows variant keywords matching the manga type metadata', () => {
    expect(
      pickMangaMatch(
        [{ ref: 'os', title: 'Look Back (One-Shot)' }],
        ['Look Back (One-Shot)'],
        { type: 'one_shot' }
      )?.ref
    ).toBe('os')
    expect(
      pickMangaMatch(
        [{ ref: 'dj', title: 'Example Doujinshi' }],
        ['Example Doujinshi'],
        { type: 'doujinshi' }
      )?.ref
    ).toBe('dj')
    expect(
      pickMangaMatch(
        [{ ref: 'dj', title: 'Example Doujinshi' }],
        ['Example'],
        { type: 'manga' }
      )
    ).toBeUndefined()
    expect(
      pickMangaMatch(
        [{ ref: 'nv', title: 'Roman Emperador (Novela)' }],
        ['Roman Emperador'],
        { type: 'light_novel' }
      )?.ref
    ).toBe('nv')
    expect(
      pickMangaMatch(
        [{ ref: 'ln', title: 'Example Title (Light Novel)' }],
        ['Example Title'],
        { type: 'novel' }
      )?.ref
    ).toBe('ln')
    expect(
      pickMangaMatch(
        [{ ref: 'nv', title: 'Roman Emperador (Novela)' }],
        ['Roman Emperador'],
        { type: 'manga' }
      )
    ).toBeUndefined()
    expect(
      pickMangaMatch(
        [{ ref: 'ov-ln', title: 'Overlord (LN)' }],
        ['Overlord'],
        { type: 'light_novel' }
      )?.ref
    ).toBe('ov-ln')
    expect(
      pickMangaMatch(
        [{ ref: 'ov-ru', title: 'Overlord (Новелла)' }],
        ['Overlord'],
        { type: 'light_novel' }
      )?.ref
    ).toBe('ov-ru')
    expect(
      pickMangaMatch(
        [{ ref: 'ov-ln', title: 'Overlord (LN)' }],
        ['Overlord'],
        { type: 'manga' }
      )
    ).toBeUndefined()
    expect(
      pickMangaMatch(
        [
          {
            ref: 'mlh',
            title: 'Too Many Losing Heroines! Novela Ligera en Español',
          },
        ],
        ['Too Many Losing Heroines!'],
        { type: 'light_novel' }
      )?.ref
    ).toBe('mlh')
    expect(
      pickMangaMatch(
        [
          {
            ref: 'mlh',
            title: 'Too Many Losing Heroines! Novela Ligera en Español',
          },
        ],
        ['Too Many Losing Heroines!'],
        { type: 'manga' }
      )
    ).toBeUndefined()
  })
})

describe('filterChaptersByMetadata', () => {
  const ch = (number: string, language = 'en') => ({
    language,
    number,
    title: null,
    sources: [
      { provider: 'p', ref: number, pageCount: null, groupName: null, priority: 0 },
    ],
  })

  test('drops year-typed phantoms while keeping legitimate long series', () => {
    const yearPhantom = filterChaptersByMetadata(
      [ch('72'), ch('2019')],
      { status: 'publishing' }
    )
    expect(yearPhantom.rejectedSeries).toBe(false)
    expect(yearPhantom.chapters.map((c) => c.number)).toEqual(['72'])

    const longSeries = filterChaptersByMetadata(
      [ch('1674'), ch('1960')],
      { status: 'publishing' }
    )
    expect(longSeries.rejectedSeries).toBe(false)
    expect(longSeries.chapters.map((c) => c.number)).toEqual(['1674', '1960'])
  })

  test('rejects homonym wrong-series collisions on finished manga unless trusted', () => {
    const rejected = filterChaptersByMetadata(
      [ch('1'), ch('12'), ch('250')],
      { status: 'finished', expectedChapters: 12 }
    )
    expect(rejected.rejectedSeries).toBe(true)
    expect(rejected.chapters).toEqual([])

    const trusted = filterChaptersByMetadata(
      [ch('1'), ch('12'), ch('250')],
      { status: 'finished', expectedChapters: 12, trustedSeries: true }
    )
    expect(trusted.rejectedSeries).toBe(false)
    expect(trusted.chapters.map((c) => c.number)).toEqual(['1', '12'])
  })

  test('caps outlier phantom chapters on finished series', () => {
    const capped = filterChaptersByMetadata(
      [ch('1'), ch('100'), ch('115'), ch('130')],
      { status: 'finished', expectedChapters: 100 }
    )
    expect(capped.rejectedSeries).toBe(false)
    expect(capped.chapters.map((c) => c.number)).toEqual(['1', '100', '115'])
  })
})

describe('selectSearchTitles', () => {
  test('prefers Latin titles when latinOnly is true and dedupes', () => {
    expect(
      selectSearchTitles(
        ['チェンソーマン', 'Chainsaw Man', 'chainsaw man', 'Chensō Man'],
        { max: 2, latinOnly: true }
      )
    ).toEqual(['Chainsaw Man', 'Chensō Man'])
    expect(selectSearchTitles(['チェンソーマン'], { max: 2, latinOnly: true })).toEqual([
      'チェンソーマン',
    ])
    expect(
      selectSearchTitles(
        ['Mushoku Tensei: Jobless Reincarnation'],
        { max: 2, latinOnly: true }
      )
    ).toEqual(['Mushoku Tensei: Jobless Reincarnation', 'Mushoku Tensei'])
  })
})

const raw = (overrides: Partial<RawMangaChapter>): RawMangaChapter => ({
  language: 'en',
  number: '1',
  ref: 'r',
  ...overrides,
})

describe('normalizeChapters', () => {
  test('drops external, unnumbered and unknown-language chapters', () => {
    const result = normalizeChapters([
      {
        provider: 'mangadex',
        chapters: [
          raw({ ref: 'ok', number: '2' }),
          raw({ ref: 'ext', number: '3', external: true }),
          raw({ ref: 'extra', number: 'Special 1' }),
          raw({ ref: 'xx', number: '4', language: 'zz-unknown' }),
          raw({ ref: '', number: '5' }),
        ],
      },
    ])
    expect(result.map((c) => c.number)).toEqual(['2'])
  })

  test('canonicalizes language and number, dedupes by language+number', () => {
    const result = normalizeChapters([
      {
        provider: 'mangadex',
        chapters: [
          raw({ language: 'pt-br', number: '10.50', ref: 'a', pageCount: 5 }),
          raw({ language: 'pt-BR', number: '10.5', ref: 'b', pageCount: 20 }),
        ],
      },
    ])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ language: 'pt-BR', number: '10.5' })
    expect(result[0]?.sources).toEqual([
      {
        provider: 'mangadex',
        ref: 'b',
        pageCount: 20,
        groupName: null,
        priority: 10,
      },
    ])
  })

  test('merges providers into one chapter ranked by the language chain', () => {
    const result = normalizeChapters([
      { provider: 'mangadex', chapters: [raw({ ref: 'md', title: 'MD' })] },
      {
        provider: 'weebcentral',
        chapters: [raw({ ref: 'wc', title: 'WC', pageCount: 7 })],
      },
      { provider: 'unlisted', chapters: [raw({ ref: 'zz' })] },
    ])
    expect(result).toHaveLength(1)
    expect(result[0]?.sources.map((s) => [s.provider, s.priority])).toEqual([
      ['weebcentral', 0],
      ['mangadex', 10],
      ['unlisted', 100],
    ])
    expect(result[0]?.title).toBe('WC')
  })

  test('filters to the allowed languages', () => {
    const result = normalizeChapters(
      [
        {
          provider: 'mangadex',
          chapters: [raw({ language: 'fr' }), raw({ language: 'en' })],
        },
      ],
      new Set(['fr'])
    )
    expect(result.map((c) => c.language)).toEqual(['fr'])
  })
})

describe('TokenBucket', () => {
  test('spends the per-minute budget then refills over time', () => {
    let now = 0
    const bucket = new TokenBucket(2, () => now)
    expect([bucket.tryTake(), bucket.tryTake(), bucket.tryTake()]).toEqual([
      true,
      true,
      false,
    ])
    now = 30_000
    expect(bucket.tryTake()).toBe(true)
    expect(bucket.tryTake()).toBe(false)
  })
})
