import { expect, test } from 'bun:test'
import { cleanAnswer } from '../../src/libs/musicbrainz/occupations.js'
import { recordOf } from '../../src/libs/musicbrainz/record.js'
import {
  itemsQuery,
  wikidataDrafts,
} from '../../src/libs/musicbrainz/wikidata.js'
import { artist } from './fixtures.js'

const rel = (type: string, resource: string, ended = false) => ({
  type,
  ended,
  url: { resource },
})

test('fills public data only: no legal or other names, no dead links', () => {
  const record = recordOf(
    'Mina Sato',
    artist('a', {
      country: 'JP',
      'life-span': { begin: '1990-04', end: null },
      aliases: [
        { name: 'Sato Mina' },
        { name: 'Hanako Tanaka', type: 'Legal name' },
        { name: 'Hanako Suzuki' },
      ],
      relations: [
        rel('official homepage', 'https://mina.example/'),
        rel('social network', 'https://twitter.com/mina'),
        rel('social network', 'https://old.example/mina'),
        rel('youtube', 'https://www.youtube.com/@old', true),
        rel('wikidata', 'https://www.wikidata.org/wiki/Q42'),
        {
          type: 'member of band',
          direction: 'forward',
          artist: { id: 'g', name: 'G' },
        },
      ],
    })
  )
  expect(record.columns).toEqual({
    kind: 'person',
    country: 'JP',
    birthday: '1990-04',
  })
  expect(record.aliases).toEqual(['Sato Mina'])
  expect(record.links.map((l) => l.site)).toEqual(['Official website', 'X'])
  expect(record.wikidataId).toBe('Q42')
  expect(record.groups).toEqual(['g'])
})

test('a group gets its formation date with precision', () => {
  const record = recordOf(
    'Mina Sato',
    artist('a', { type: 'Group', 'life-span': { begin: '2001', end: '2009' } })
  )
  expect(record.columns).toMatchObject({
    formed_date: '2001-01-01',
    formed_precision: 'year',
    active_to: 2009,
  })
})

test('the Wikidata step drops sensitive values', async () => {
  const row = (value: string) => ({
    id: { value: '1' },
    item: { value: 'http://www.wikidata.org/entity/Q42' },
    prop: { value: 'occupation' },
    value: { value },
  })
  const { drafts, noLinks } = await wikidataDrafts(
    [{ id: 1, name: 'Mina Sato', item: 'Q42' }],
    {
      query: async () =>
        cleanAnswer({
          results: { bindings: [row('singer'), row('politician')] },
        }),
    }
  )
  expect(drafts.get(1)?.facts.map((f) => f.value)).toEqual(['singer'])
  expect([...noLinks]).toEqual([1])
  expect(itemsQuery([{ id: 1, name: 'm', item: 'Q42' }])).toContain(
    'VALUES (?id ?item) { ("1" wd:Q42) }'
  )
})
