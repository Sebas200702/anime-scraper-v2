import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  galleryImageKey,
  galleryUrl,
  normalizeGalleryUrl,
  parseGalleryImages,
} from '../../src/libs/images/malGalleries/parse.js'

const fixture = (name: string) =>
  readFileSync(`tests/fixtures/images/malGalleries/${name}`, 'utf8')

describe('parseGalleryImages (real MAL pages)', () => {
  test('anime /pics: every large poster, in page order', () => {
    const { images, skippedPlaceholders } = parseGalleryImages(
      fixture('anime-pics.html')
    )
    expect(images.length).toBe(8)
    expect(images[0]).toBe(
      'https://cdn.myanimelist.net/images/anime/7/20451l.jpg'
    )
    expect(images.every((u) => /\/images\/anime\/.+l\.jpg$/.test(u))).toBe(true)
    expect(new Set(images).size).toBe(images.length)
    expect(skippedPlaceholders).toBe(0)
  })

  test('character /pictures: gallery anchors only, not related-anime thumbs', () => {
    const { images } = parseGalleryImages(fixture('character-pictures.html'))
    expect(images.length).toBe(14)
    expect(images[0]).toBe(
      'https://cdn.myanimelist.net/images/characters/16/80310.jpg'
    )
    expect(images.every((u) => u.includes('/images/characters/'))).toBe(true)
  })

  test('people /pictures: voice actor images', () => {
    const { images } = parseGalleryImages(fixture('people-pictures.html'))
    expect(images.length).toBe(10)
    expect(images[0]).toBe(
      'https://cdn.myanimelist.net/images/voiceactors/1/12273.jpg'
    )
  })

  test('page without gallery anchors yields nothing', () => {
    expect(parseGalleryImages('<html><body>x</body></html>')).toEqual({
      images: [],
      skippedPlaceholders: 0,
    })
  })

  test('placeholders are dropped and counted (S1 detector)', () => {
    const html = `<a class="js-picture-gallery" href="https://cdn.myanimelist.net/images/questionmark_23.gif?s=ab"></a>
      <a class="js-picture-gallery" href="https://cdn.myanimelist.net/images/characters/1/2.jpg"></a>`
    const out = parseGalleryImages(html)
    expect(out.images).toEqual([
      'https://cdn.myanimelist.net/images/characters/1/2.jpg',
    ])
    expect(out.skippedPlaceholders).toBe(1)
  })
})

describe('normalizeGalleryUrl', () => {
  test('strips /r/WxH and ?s= signature', () => {
    expect(
      normalizeGalleryUrl(
        'https://cdn.myanimelist.net/r/225x350/images/characters/1/2.jpg?s=abc'
      )
    ).toBe('https://cdn.myanimelist.net/images/characters/1/2.jpg')
  })

  test('anime thumbnail suffix t becomes large l', () => {
    expect(
      normalizeGalleryUrl(
        'https://cdn.myanimelist.net/images/anime/7/20451t.jpg'
      )
    ).toBe('https://cdn.myanimelist.net/images/anime/7/20451l.jpg')
  })

  test('rejects non-MAL and non-http values', () => {
    expect(normalizeGalleryUrl('https://example.com/a.jpg')).toBeUndefined()
    expect(normalizeGalleryUrl('/images/a.jpg')).toBeUndefined()
    expect(normalizeGalleryUrl(undefined)).toBeUndefined()
  })
})

describe('galleryImageKey', () => {
  const cdn = 'https://cdn.myanimelist.net'
  test('same image under size suffix, signature and resize prefix collides', () => {
    const base = galleryImageKey(`${cdn}/images/anime/7/20451.jpg`)
    expect(galleryImageKey(`${cdn}/images/anime/7/20451l.jpg`)).toBe(base)
    expect(galleryImageKey(`${cdn}/r/50x70/images/anime/7/20451.jpg?s=x`)).toBe(
      base
    )
  })

  test('different images differ', () => {
    expect(galleryImageKey(`${cdn}/images/anime/7/1.jpg`)).not.toBe(
      galleryImageKey(`${cdn}/images/anime/7/2.jpg`)
    )
  })
})

describe('galleryUrl', () => {
  test('builds the three gallery URLs', () => {
    expect(galleryUrl('anime', 1535)).toBe(
      'https://myanimelist.net/anime/1535/_/pics'
    )
    expect(galleryUrl('character', 417)).toBe(
      'https://myanimelist.net/character/417/_/pictures'
    )
    expect(galleryUrl('people', 5)).toBe(
      'https://myanimelist.net/people/5/_/pictures'
    )
  })
})
