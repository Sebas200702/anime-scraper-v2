import { expect, test } from 'bun:test'
import { allowedOnly } from '../../src/libs/musicbrainz/allowed.js'

const raw = {
  id: 'a',
  type: 'Person',
  name: 'Mina Sato',
  'sort-name': 'Sato, Mina',
  country: 'JP',
  gender: 'female',
  'gender-id': 'x',
  disambiguation: 'singer',
  area: { name: 'Japan' },
  'begin-area': { name: 'Town' },
  'end-area': { name: 'Place' },
  ipis: ['1'],
  tags: [{ name: 'tag' }],
  'life-span': { begin: '1990', end: '2020', ended: true },
  aliases: [
    { name: 'Real Name', type: 'Legal name', 'sort-name': 'Name, Real' },
    { name: 'Mina', type: null, locale: 'en' },
  ],
  relations: [
    { type: 'married', artist: { id: 'm', name: 'M' } },
    {
      type: 'member of band',
      direction: 'forward',
      artist: { id: 'g', name: 'G', disambiguation: 'd' },
    },
    { type: 'official homepage', url: { id: 'u', resource: 'https://m.jp/' } },
    { type: 'biography', url: { resource: 'https://bio.example/' } },
  ],
}

const kept = {
  id: 'a',
  type: 'Person',
  name: 'Mina Sato',
  'sort-name': 'Sato, Mina',
  country: 'JP',
  'life-span': { begin: '1990', end: '2020' },
  aliases: [{ name: 'Mina', type: null }],
  relations: [
    {
      type: 'member of band',
      direction: 'forward',
      artist: { id: 'g', name: 'G' },
    },
    { type: 'official homepage', url: { resource: 'https://m.jp/' } },
  ],
}

test('keeps only the allowed fields of a lookup and of a search', () => {
  expect(allowedOnly(raw)).toEqual(kept)
  expect(allowedOnly({ created: 'x', count: 1, artists: [raw] })).toEqual({
    count: 1,
    artists: [kept],
  })
  expect(
    allowedOnly({
      count: 1,
      recordings: [
        {
          id: 'r',
          title: 'Song',
          tags: [],
          releases: [{ id: 'x' }],
          'artist-credit': [{ name: 'n', artist: { id: 'a', name: 'n' } }],
        },
      ],
    })
  ).toEqual({
    count: 1,
    recordings: [
      { id: 'r', title: 'Song', 'artist-credit': [{ artist: { id: 'a' } }] },
    ],
  })
})
