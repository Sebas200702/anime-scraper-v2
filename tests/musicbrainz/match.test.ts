import { describe, expect, test } from 'bun:test'
import { identify } from '../../src/libs/musicbrainz/match.js'
import { titleForms } from '../../src/libs/musicbrainz/names.js'
import { artist, fakeBrainz, recording } from './fixtures.js'

const subject = { id: 1, name: 'Mina Sato', songs: ['Blue Sky (青空)'] }

describe('identify', () => {
  test('confirms the artist credited on a song of the same title', async () => {
    const brainz = fakeBrainz(
      [artist('a')],
      [recording('a', 'Blue Sky (TV size)')]
    )
    const match = await identify(subject, brainz)
    expect(match).toMatchObject({
      status: 'confirmed',
      artist: { id: 'a' },
      songs: ['Blue Sky (青空)'],
    })
  })

  test('a name alone never confirms', async () => {
    const brainz = fakeBrainz([artist('a')], [recording('a', 'Red Sky')])
    expect(await identify(subject, brainz)).toMatchObject({
      status: 'doubtful',
      reason: 'name-only',
    })
  })

  test('a song alone never confirms', async () => {
    const brainz = fakeBrainz(
      [artist('a', { name: 'Other Person', 'sort-name': 'Person, Other' })],
      [recording('a', 'Blue Sky')]
    )
    expect(await identify(subject, brainz)).toEqual({
      status: 'not-found',
      reason: 'no-name',
    })
    expect(brainz.asked).toHaveLength(1)
  })

  test('two artists that both pass are a doubt', async () => {
    const brainz = fakeBrainz(
      [artist('a'), artist('b')],
      [recording('a', 'Blue Sky'), recording('b', '青空')]
    )
    expect(await identify(subject, brainz)).toMatchObject({
      status: 'doubtful',
      reason: 'two-candidates',
    })
  })

  test('matches by alias', async () => {
    const brainz = fakeBrainz(
      [
        artist('a', {
          name: '佐藤ミナ',
          'sort-name': '佐藤ミナ',
          aliases: [{ name: 'Mina Satō' }],
        }),
      ],
      [recording('a', '青空')]
    )
    expect((await identify(subject, brainz)).status).toBe('confirmed')
  })

  test('a character credit is never searched', async () => {
    const brainz = fakeBrainz([artist('a')], [recording('a', 'Blue Sky')])
    const match = await identify(
      { ...subject, name: 'Hana (CV: Mina Sato)' },
      brainz
    )
    expect(match).toEqual({ status: 'not-found', reason: 'character-credit' })
    expect(brainz.asked).toHaveLength(0)
  })

  test('a native form in parentheses does not confirm by itself', async () => {
    const brainz = fakeBrainz(
      [artist('a', { name: '佐藤ミナ', 'sort-name': '佐藤ミナ' })],
      [recording('a', 'Blue Sky')]
    )
    const match = await identify(
      { ...subject, name: 'Hana (佐藤ミナ)' },
      brainz
    )
    expect(match.status).toBe('not-found')
  })
})

test('title forms drop sizes and split scripts', () => {
  expect(titleForms('1: "Blue Sky (青空)" by Mina (ep 2)')).toEqual([
    'Blue Sky',
    '青空',
  ])
  expect(titleForms('Blue Sky ~TV ver.~')).toEqual(['Blue Sky'])
  expect(titleForms('Blue Sky (Remix)')).toEqual(['Blue Sky (Remix)'])
})
