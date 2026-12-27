import { describe, expect, test } from 'bun:test'
import { contamination } from '../../src/libs/images/foreignArtwork/episodeMatch.js'

const thumb = (path: string) => `https://artworks.thetvdb.com/banners/${path}`

const foreign = {
  id: 7,
  episodes: [
    {
      number: 1,
      name: 'Somebody Else',
      aired: '1999-01-02',
      image: thumb('v4/episode/5/screencap/a.jpg'),
    },
  ],
}

describe('contamination', () => {
  test('counts thumbnails, titles and dates of the foreign series', () => {
    const found = contamination(
      [
        {
          number: 1,
          title: 'Somebody Else',
          aired: '1999-01-02T00:00:00+00:00',
          thumbs: [thumb('v4/episode/5/screencap/a.jpg')],
        },
        {
          number: 2,
          title: 'Own title',
          aired: null,
          thumbs: [thumb('episodes/7/2.jpg'), thumb('episodes/8/2.jpg')],
        },
      ],
      [foreign]
    )
    expect(found).toEqual({ thumbnails: 2, titles: 1, dates: 1 })
  })

  test('a placeholder episode title is not evidence', () => {
    const generic = {
      id: 7,
      episodes: [{ number: 1, name: 'Episode 1', aired: null, image: null }],
    }
    expect(
      contamination(
        [{ number: 1, title: 'Episode 1', aired: null, thumbs: [] }],
        [generic]
      )
    ).toEqual({ thumbnails: 0, titles: 0, dates: 0 })
  })
})
