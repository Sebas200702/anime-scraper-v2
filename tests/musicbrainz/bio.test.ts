import { expect, test } from 'bun:test'
import { leadOf, namesAnother } from '../../src/libs/musicbrainz/bio/prose.js'
import { bioSql } from '../../src/libs/musicbrainz/bio/sql.js'
import { articles } from '../../src/libs/musicbrainz/bio/wikipedia.js'

test('takes the first paragraph as written, but for a birth name', () => {
  const intro =
    'Mina Sato (born Hanako Suzuki; 1 May 1970) is a Japanese singer of anime themes.\nShe married in 2001.'
  expect(leadOf(intro, 'Mina Sato')).toEqual({
    about: 'Mina Sato (1 May 1970) is a Japanese singer of anime themes.',
  })
})

test('loads nothing short, sensitive or naming another name', () => {
  const rest = ' She sings the themes of many anime series.'
  expect(leadOf('A singer.', 'Singer')).toEqual({ skipped: 'short' })
  expect(leadOf(`Mina is the daughter of a singer.${rest}`, 'Mina')).toEqual({
    skipped: 'sensitive',
  })
  expect(leadOf(`Mina was born Hanako Suzuki.${rest}`, 'Mina')).toEqual({
    skipped: 'other-name',
  })
  expect(namesAnother('born May 1, 1970 in Tokyo')).toBe(false)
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

test('fills only an empty biography, the text alone', () => {
  const sql = bioSql([{ id: 1, name: 'M', about: 'Text.', url: 'u' }])
  expect(sql).toContain("'Text.'")
  expect(sql).toContain('a.about IS NULL')
})

test('loads nothing that opens with another name', () => {
  const text =
    'Hanako Suzuki, known professionally as Mina, is a Japanese singer.'
  expect(leadOf(text, 'Mina')).toEqual({ skipped: 'other-name' })
  expect(
    leadOf(
      'Mina Ann Sato is a singer of many anime themes, films and games.',
      'Mina Sato'
    )
  ).toHaveProperty('about')
})
