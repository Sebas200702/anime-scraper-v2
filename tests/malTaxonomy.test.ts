import { describe, expect, test } from 'bun:test'
import { classifyMalGenre } from '../src/libs/mal/taxonomy.js'
import { processAnimeMalDetails } from '../src/processors/mal.js'
import type { ScrapingTask } from '../src/types/index.js'

describe('classifyMalGenre', () => {
  test('known ids keep the authoritative id map', () => {
    expect(classifyMalGenre(25, 'Shoujo')).toBe('demographic')
    expect(classifyMalGenre(35, 'Harem')).toBe('theme')
    expect(classifyMalGenre(1, 'Action')).toBe('genre')
  })

  test('unmapped id falls back to the name (Kids is a demographic)', () => {
    expect(classifyMalGenre(15, 'Kids')).toBe('demographic')
    expect(classifyMalGenre(3, ' Cars ')).toBe('theme')
  })

  test('Boys Love / Girls Love and unknown names stay genres', () => {
    expect(classifyMalGenre(28, 'Boys Love')).toBe('genre')
    expect(classifyMalGenre(26, 'Girls Love')).toBe('genre')
    expect(classifyMalGenre(9999, 'Something New')).toBe('genre')
    expect(classifyMalGenre(9999)).toBe('genre')
  })
})

describe('processAnimeMalDetails taxonomy routing', () => {
  test('routes every MAL entry to its own table and junction', () => {
    const result = processAnimeMalDetails(
      {
        id: 7,
        title: 'x',
        genres: [
          { id: 1, name: 'Action' },
          { id: 15, name: 'Kids' },
          { id: 3, name: 'Cars' },
        ],
      } as never,
      {
        payload: { animeId: 7 },
        entityId: 'anime_mal_7',
      } as unknown as ScrapingTask
    )
    expect(result.genres.map((g) => g.malId)).toEqual([1])
    expect(result.demographics.map((g) => g.malId)).toEqual([15])
    expect(result.themes.map((g) => g.malId)).toEqual([3])
    expect(result.animeGenres).toEqual([{ animeId: 7, genreId: 1 }])
    expect(result.animeDemographics).toEqual([
      { animeId: 7, demographicId: 15 },
    ])
    expect(result.animeThemes).toEqual([{ animeId: 7, themeId: 3 }])
  })
})
