import { describe, expect, test } from 'bun:test'
import {
  parseAnimeBatch,
  parseCharactersPage,
  parseMangaMappings,
  parsePeopleMappings,
} from '../../src/libs/images/kitsu/parse.js'
import anime from '../fixtures/images/kitsu/anime-batch.json' with {
  type: 'json',
}
import characters from '../fixtures/images/kitsu/characters-page.json' with {
  type: 'json',
}
import manga from '../fixtures/images/kitsu/manga-mappings.json' with {
  type: 'json',
}
import people from '../fixtures/images/kitsu/people-mappings.json' with {
  type: 'json',
}

describe('kitsu parsing', () => {
  test('anime batch: poster original + banner large per kitsu id', () => {
    const parsed = parseAnimeBatch(anime)
    expect(parsed.map((p) => p.kitsuId)).toEqual([1, 2, 3])
    expect(parsed[0]?.poster).toBe(
      'https://media.kitsu.app/anime/poster_images/1/original.jpg'
    )
    expect(parsed[0]?.cover).toContain('/anime/1/cover_image/large-')
  })

  test('manga mappings: MAL id -> kitsu item with cover and banner', () => {
    const parsed = parseMangaMappings(manga)
    expect(parsed.find((m) => m.malId === 2)).toMatchObject({
      kitsuId: 8,
      poster:
        'https://media.kitsu.app/manga/8/poster_image/67d602c20d1bf0eeb43e1a363c59ed5b.jpg',
    })
    expect(parsed.find((m) => m.malId === 2)?.cover).toContain('large-')
    expect(parsed).toHaveLength(4)
  })

  test('people mappings: unmapped MAL ids are absent, image is the original', () => {
    const parsed = parsePeopleMappings(people)
    expect(parsed.map((p) => p.malId).sort()).toEqual([1, 2, 3])
    expect(parsed.find((p) => p.malId === 1)).toMatchObject({
      kitsuId: 442,
      poster: 'https://media.kitsu.app/people/images/442/original.jpg',
    })
  })

  test('characters page: malId + image, next link kept', () => {
    const page = parseCharactersPage(characters)
    expect(page.characters.length).toBeGreaterThan(0)
    for (const c of page.characters) {
      expect(c.malId).toBeGreaterThan(0)
      expect(c.image).toStartWith('https://media.kitsu.app/')
    }
    expect(page.next).toContain('page%5Boffset%5D=3')
  })

  test('null images and bad payloads yield nothing', () => {
    const empty = {
      data: [{ id: '9', type: 'anime', attributes: { posterImage: null } }],
    }
    expect(parseAnimeBatch(empty)).toEqual(
      [{ kitsuId: 9 }].map((x) => ({
        ...x,
        poster: undefined,
        cover: undefined,
      }))
    )
    expect(parseAnimeBatch(null)).toEqual([])
    expect(parseCharactersPage('x')).toEqual({ characters: [], next: null })
    expect(parseMangaMappings({ data: [], included: [] })).toEqual([])
  })
})
