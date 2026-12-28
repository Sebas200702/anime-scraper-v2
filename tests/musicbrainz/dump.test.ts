import { expect, test } from 'bun:test'
import { csvFields } from '../../src/libs/musicbrainz/dump/csv.js'
import {
  keptArtist,
  keptCredits,
  wantedOf,
} from '../../src/libs/musicbrainz/dump/filter.js'
import { splitLines } from '../../src/libs/musicbrainz/dump/lines.js'
import { indexSource } from '../../src/libs/musicbrainz/dump/source.js'
import { identify } from '../../src/libs/musicbrainz/match.js'

const ID = '022589ac-7177-460d-a178-9976cf70e29f'
const wanted = wantedOf([{ name: 'Mina Sato', songs: ['Blue Sky (青空)'] }])
const line = JSON.stringify({
  id: ID,
  name: '佐藤ミナ',
  'sort-name': 'Sato, Mina',
  gender: 'female',
  tags: [{ name: 'x' }],
  aliases: [{ name: 'Legal Person', type: 'Legal name' }],
})
const columns = { ids: 0, title: 1 }

test('reads quoted CSV fields', () => {
  expect(csvFields('1,"a, ""b""",,c')).toEqual(['1', 'a, "b"', '', 'c'])
})

test('keeps our namesakes, stripped, and their songs of our titles', () => {
  const artist = keptArtist(line, wanted)
  expect(JSON.stringify(artist)).not.toMatch(/female|tags|Legal/)
  expect(
    keptArtist(line.replace('Sato, Mina', 'Other, One'), wanted)
  ).toBeNull()
  const ids = new Set([ID])
  expect(keptCredits(`${ID},青空`, columns, ids, wanted)).toEqual([
    { arid: ID, title: '青空' },
  ])
  expect(keptCredits(`${ID},Red Sky`, columns, ids, wanted)).toEqual([])
})

test('the index answers the match rule', async () => {
  const artist = keptArtist(line, wanted)
  if (!artist) throw new Error('not kept')
  const source = indexSource([artist], [{ arid: ID, title: 'Blue Sky' }])
  const match = await identify(
    { id: 1, name: 'Mina Sato', songs: ['Blue Sky (青空)'] },
    source
  )
  expect(match.status).toBe('confirmed')
})

test('splits lines on newlines only, across chunks', async () => {
  const chunks = async function* () {
    yield '{"a":"x\u2028y"}\n{"b"'
    yield ':1}\n'
  }
  const lines = await Array.fromAsync(splitLines(chunks()))
  expect(lines).toEqual(['{"a":"x\u2028y"}', '{"b":1}'])
})
