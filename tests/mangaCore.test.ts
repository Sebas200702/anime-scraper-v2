import { describe, expect, test } from 'bun:test'
import { parseChapterNumber } from '../src/libs/manga-providers/chapter-number.js'
import { normalizeChapters } from '../src/libs/manga-providers/normalize.js'
import { pickMangaMatch } from '../src/libs/manga-providers/title-match.js'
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
