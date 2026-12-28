import { describe, expect, test } from 'bun:test'
import { bySecondSource } from '../../src/libs/musicbrainz/second.js'
import { artist } from './fixtures.js'

const subject = { name: 'Mina Sato', songs: ['Blue Sky (青空)'] }
const hit = (over = {}) => ({
  source: 'deezer' as const,
  artist: 'Mina Sato',
  title: 'Blue Sky',
  artistId: '7',
  ...over,
})
const none = async () => artist('x')

describe('bySecondSource', () => {
  test('one namesake and a store with that artist and song confirm', async () => {
    const found = await bySecondSource(subject, [artist('a')], [hit()], none)
    expect(found?.artist.id).toBe('a')
    expect(found?.song).toBe('Blue Sky (青空)')
  })

  test('another title or another artist does not confirm', async () => {
    for (const bad of [{ title: 'Blue Skies' }, { artist: 'Mina Sato Band' }])
      expect(
        await bySecondSource(subject, [artist('a')], [hit(bad)], none)
      ).toBeNull()
  })

  test('several namesakes need the shared artist link', async () => {
    const candidates = [artist('a'), artist('b')]
    const linked = async (id: string) =>
      artist(id, {
        relations:
          id === 'b'
            ? [
                {
                  type: 'free streaming',
                  url: { resource: 'https://www.deezer.com/artist/7' },
                },
              ]
            : [],
      })
    expect(await bySecondSource(subject, candidates, [hit()], none)).toBeNull()
    const found = await bySecondSource(subject, candidates, [hit()], linked)
    expect(found?.artist.id).toBe('b')
  })

  test('a different native spelling stays doubtful', async () => {
    const found = await bySecondSource(
      { name: 'Meng Xu (孟徐)', songs: ['Thanks'] },
      [artist('a', { name: '徐梦', 'sort-name': 'Xu, Meng' })],
      [hit({ artist: 'Meng Xu', title: 'Thanks' })],
      none
    )
    expect(found).toBeNull()
  })
})
