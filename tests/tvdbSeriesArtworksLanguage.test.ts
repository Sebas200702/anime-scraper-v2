import { describe, expect, test } from 'bun:test'
import { processTvdbSeriesArtworks } from '../src/processors/tvdbSeriesArtworks.js'
import type { ScrapingTask } from '../src/types/index.js'

const task = {
  payload: { anime_id: 7, type: 'series' },
} as unknown as ScrapingTask
const raw = (artworks: object[]) =>
  ({ data: { artworks } }) as unknown as Parameters<
    typeof processTvdbSeriesArtworks
  >[0]

describe('processTvdbSeriesArtworks language (S3)', () => {
  test('guarda el idioma del artwork; vacío o ausente queda null', () => {
    const result = processTvdbSeriesArtworks(
      raw([
        { type: 23, image: 'https://a/eng.png', language: 'eng' },
        { type: 23, image: 'https://a/jpn.png', language: 'jpn' },
        { type: 23, image: 'https://a/empty.png', language: '' },
        { type: 23, image: 'https://a/none.png' },
      ]),
      task
    ) as { artworks: { src: string; language: string | null }[] }
    expect(result.artworks.map((a) => [a.src, a.language])).toEqual([
      ['https://a/eng.png', 'eng'],
      ['https://a/jpn.png', 'jpn'],
      ['https://a/empty.png', null],
      ['https://a/none.png', null],
    ])
  })
})
