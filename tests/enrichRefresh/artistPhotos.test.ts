import { describe, expect, test } from 'bun:test'
import { newArtistPhotos } from '../../src/libs/enrich-refresh/steps/artistPhotos.js'
import type { NewMedia } from '../../src/types/index.js'

const uri = (name: string) =>
  `http://commons.wikimedia.org/wiki/Special:FilePath/${name}`

const deps = (saved: NewMedia[], columns = false) => ({
  columns: async () => columns,
  credited: async (rows: NewMedia[]) => {
    saved.push(...rows)
    return rows.length
  },
  subjects: async () => [
    { id: 1, name: 'A', item: 'mbid-a' },
    { id: 2, name: 'B', item: 'mbid-b' },
  ],
  sparql: {
    query: async () => ({
      results: {
        bindings: ['a', 'b'].map((k) => ({
          key: { value: `mbid-${k}` },
          item: { value: `http://www.wikidata.org/entity/Q${k}` },
          img: { value: uri(`${k}.jpg`) },
        })),
      },
    }),
  },
  post: async () => ({
    query: {
      pages: ['a', 'b'].map((k) => ({
        title: `File:${k}.jpg`,
        imageinfo: [
          {
            mime: 'image/jpeg',
            width: 500,
            height: 600,
            extmetadata: {
              LicenseShortName: { value: k === 'a' ? 'CC0' : 'CC BY 4.0' },
              LicenseUrl: {
                value: 'https://creativecommons.org/licenses/by/4.0',
              },
            },
          },
        ],
      })),
    },
  }),
  save: async (rows: NewMedia[]) => {
    saved.push(...rows)
    return rows.length
  },
})

describe('daily artist pictures from Wikidata', () => {
  test('stores only what needs no credit, in the staff shape', async () => {
    const saved: NewMedia[] = []
    expect(await newArtistPhotos([1, 2], deps(saved))).toEqual({
      filled: 1,
      again: [],
    })
    expect(saved).toEqual([
      {
        entityType: 'artist',
        entityId: 1,
        mediaType: 'poster',
        src: 'https://commons.wikimedia.org/wiki/Special:FilePath/a.jpg?width=600',
        size: null,
        source: 'wikidata',
        priority: 50,
      },
    ])
  })

  test('with credit columns stores CC BY too, with its licence', async () => {
    const saved: NewMedia[] = []
    expect(await newArtistPhotos([1, 2], deps(saved, true))).toMatchObject({
      filled: 2,
    })
    expect(saved[1]).toMatchObject({ entityId: 2, license: 'CC BY 4.0' })
  })

  test('leaves unasked artists for the next run past the deadline', async () => {
    const saved: NewMedia[] = []
    expect(await newArtistPhotos([1, 2, 3], deps(saved), 0)).toEqual({
      filled: 0,
      again: [1, 2],
    })
  })
})
