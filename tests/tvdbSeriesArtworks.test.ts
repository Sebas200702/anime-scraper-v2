import { describe, expect, test } from 'bun:test'
import { processTvdbSeriesArtworks } from '../src/processors/tvdbSeriesArtworks.js'
import { isTvdbAnimated } from '../src/shared/tvdbAnimation.js'
import type { ScrapingTask } from '../src/types/index.js'

const task = {
  payload: { anime_id: 7, type: 'series' },
} as unknown as ScrapingTask
const raw = (genres: { name: string }[] | undefined) =>
  ({
    data: {
      genres,
      artworks: [{ type: 23, image: 'https://a/x.png', language: 'eng' }],
    },
  }) as unknown as Parameters<typeof processTvdbSeriesArtworks>[0]
const count = (r: unknown) =>
  Array.isArray(r) ? r.length : (r as { artworks: unknown[] }).artworks.length

describe('isTvdbAnimated', () => {
  test('solo es falso con géneros no vacíos sin anime/animation', () => {
    expect(isTvdbAnimated([{ name: 'Drama' }])).toBe(false)
    expect(isTvdbAnimated([{ name: 'Anime' }, { name: 'Drama' }])).toBe(true)
    expect(isTvdbAnimated([{ name: 'Animation' }])).toBe(true)
    expect(isTvdbAnimated([])).toBe(true)
    expect(isTvdbAnimated(undefined)).toBe(true)
  })
})

describe('processTvdbSeriesArtworks género', () => {
  test('genres [Drama] => sin artworks', () => {
    expect(
      count(processTvdbSeriesArtworks(raw([{ name: 'Drama' }]), task))
    ).toBe(0)
  })
  test('genres [Anime, Drama] => artworks', () => {
    expect(
      count(
        processTvdbSeriesArtworks(
          raw([{ name: 'Anime' }, { name: 'Drama' }]),
          task
        )
      )
    ).toBe(1)
  })
  test('genres [] o ausente => artworks', () => {
    expect(count(processTvdbSeriesArtworks(raw([]), task))).toBe(1)
    expect(count(processTvdbSeriesArtworks(raw(undefined), task))).toBe(1)
  })
})
