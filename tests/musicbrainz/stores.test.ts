import { expect, test } from 'bun:test'
import { createStores } from '../../src/libs/musicbrainz/stores.js'

const memory = () => {
  const map = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    set: async (key: string, value: unknown) => void map.set(key, value),
    map,
  }
}

test('keeps only artist, title, id and picture, and waits out a quota', async () => {
  const store = memory()
  const answers = [
    { error: { code: 4 } },
    {
      data: [
        {
          title: 'Blue Sky',
          preview: 'https://p/x.mp3',
          artist: { id: 7, name: 'Mina', picture_medium: 'https://p/a.jpg' },
        },
      ],
    },
  ]
  const stores = createStores({
    store,
    wait: async () => {},
    apple: async () => ({ results: [] }),
    deezer: async () => answers.shift(),
  })
  expect(await stores.deezer('Mina', 'Blue Sky')).toEqual([
    {
      source: 'deezer',
      artist: 'Mina',
      title: 'Blue Sky',
      artistId: '7',
      picture: 'https://p/a.jpg',
    },
  ])
  expect(JSON.stringify([...store.map.values()])).not.toContain('mp3')
})
