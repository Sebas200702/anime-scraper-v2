import { expect, test } from 'bun:test'
import {
  isSensitiveSentence,
  summaryOf,
} from '../../src/libs/musicbrainz/bio/prose.js'
import { bioSql } from '../../src/libs/musicbrainz/bio/sql.js'
import { articles } from '../../src/libs/musicbrainz/bio/wikipedia.js'

test('drops sensitive sentences, brackets and what leans on them', () => {
  const intro =
    'Mina Sato (born Hanako Suzuki; 1 May 1970) is a Japanese singer. ' +
    'She married in 2001. This led to a break. She sang many anime themes.'
  expect(summaryOf(intro)).toBe(
    'Mina Sato is a Japanese singer. She sang many anime themes.'
  )
})

test('stores nothing when the first sentence is hit', () => {
  expect(summaryOf('Mina Sato is the daughter of a singer. She sings.')).toBe(
    null
  )
})

test('knows other names from places and dates after born', () => {
  expect(isSensitiveSentence('She was born Hanako Suzuki.')).toBe(true)
  expect(isSensitiveSentence('She was born in Tokyo on May 1.')).toBe(false)
  expect(isSensitiveSentence('He was born May 1, 1970.')).toBe(false)
  expect(isSensitiveSentence('A personal song of the season.')).toBe(false)
})

test('takes the article of the item and no other', async () => {
  const get = async (url: string) =>
    url.includes('wikidata')
      ? {
          entities: {
            Q1: { sitelinks: { enwiki: { title: 'Mina Sato' } } },
            Q2: {},
          },
        }
      : { query: { pages: [{ title: 'Mina Sato', extract: 'Intro.' }] } }
  const [batch] = await Array.fromAsync(articles(['Q1', 'Q2'], get))
  expect(batch?.[0]?.[1]?.url).toBe('https://en.wikipedia.org/wiki/Mina_Sato')
  expect(batch?.[1]).toEqual(['Q2', null])
})

test('credits the source and fills only an empty biography', () => {
  const sql = bioSql([{ id: 1, name: 'M', about: 'Text.', url: 'u' }])
  expect(sql).toContain('(Source: Wikipedia, CC BY-SA 4.0)')
  expect(sql).toContain('a.about IS NULL')
})
