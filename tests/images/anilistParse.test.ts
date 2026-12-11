import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  parseCharacterImages,
  parseMangaImages,
  parseMediaStaff,
  parseVoiceActors,
} from '../../src/libs/images/anilist/parse.js'
import {
  characterImagesQuery,
  voiceActorsQuery,
} from '../../src/libs/images/anilist/queries.js'

const load = (name: string) =>
  JSON.parse(readFileSync(`tests/fixtures/images/anilist/${name}.json`, 'utf8'))

describe('anilist parsing', () => {
  it('maps character ids to image.large and keeps nulls out', () => {
    const images = parseCharacterImages(load('characters-page'))
    expect(images.get(1)).toContain('b1-ChxaldmieFlQ.png')
    expect(images.get(3)).toContain('default.jpg')
    expect(images.has(4)).toBe(false)
  })

  it('dedupes voice actors per character and skips null aliases', () => {
    const byCharacter = parseVoiceActors(load('voice-actors'))
    expect(byCharacter.has(41)).toBe(false)
    const first = byCharacter.get(40) ?? []
    expect(first.map((v) => v.id).sort()).toEqual([95075, 95472])
    const tanaka = first.find((v) => v.id === 95075)
    expect(tanaka?.language).toBe('Japanese')
    expect(tanaka?.names).toContain('Mayumi Tanaka')
    expect(tanaka?.names).toContain('田中真弓')
    expect(tanaka?.names).toContain('Mayumi Abe (阿部真弓)')
  })

  it('parses anime staff edges with pagination flag', () => {
    const staff = parseMediaStaff(load('media-staff'))
    expect(staff?.mediaId).toBe(21)
    expect(staff?.hasNextPage).toBe(true)
    expect(staff?.nodes).toHaveLength(2)
    expect(staff?.nodes[1]?.image).toBeNull()
  })

  it('parses manga cover (extraLarge first, large fallback) and banner', () => {
    const manga = parseMangaImages(load('manga-page'))
    expect(manga.get(30002)?.cover).toContain('/cover/large/')
    expect(manga.get(30002)?.banner).toContain('/banner/')
    expect(manga.get(30003)?.cover).toContain('/cover/medium/')
    expect(manga.get(30003)?.banner).toBeNull()
  })

  it('returns empty results for a response without data', () => {
    expect(parseCharacterImages({ data: null }).size).toBe(0)
    expect(parseVoiceActors({ data: null }).size).toBe(0)
    expect(parseMediaStaff({ data: null })).toBeNull()
  })
})

describe('anilist queries', () => {
  it('sorts ids so identical batches share a cache key', () => {
    expect(characterImagesQuery([3, 1, 2]).variables.ids).toEqual([1, 2, 3])
  })

  it('aliases one Character(id) per requested id', () => {
    const query = voiceActorsQuery([7, 5])
    expect(query).toContain('c5:Character(id:5)')
    expect(query).toContain('c7:Character(id:7)')
    expect(query).toContain('voiceActorRoles')
  })
})
