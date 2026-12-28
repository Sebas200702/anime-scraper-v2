/** The labelled lines of a licence post: each title brings its own. */
import { describe, expect, test } from 'bun:test'
import { extractFacts } from '../../src/libs/news/facts.js'

const lines = [
  'The company has announced the following titles:',
  'Title: An Earlier One manga',
  'Author(s): Somebody Else',
  'Release Date: March 2027 (volume 1)',
  'Title: A Big Rabbit Has Taken a Liking to Me?! manga',
  'Author(s): Magao Itsuka',
  'Release Date: November 2027 (volume 1)',
  'Title: Another One light novel',
  'Author(s): Nobody Here',
  'Release Date: May 2028 (volume 1)',
]
const read = (rows: string[]) =>
  extractFacts({
    title:
      'Seven Seas Licenses A Big Rabbit Has Taken a Liking to Me?! Manga, 17 More Titles',
    html: rows.map((l) => `<p>${l}</p>`).join(''),
    language: 'en',
    publishedAt: new Date('2026-12-26T16:00:00Z'),
  }) as Record<string, any>

describe('the licensed title of the headline', () => {
  test('brings its author and its release, and no other', () => {
    const facts = read(lines)
    expect(facts.about).toEqual(['author|Magao Itsuka'])
    expect(facts.dated).toEqual([
      'release|2027-11|A Big Rabbit Has Taken a Liking to Me?! volume 1',
    ])
    expect(JSON.stringify(facts)).not.toMatch(/Somebody|Nobody|2028|2027-03/)
  })

  test('takes nothing from the next title when its own lines miss', () => {
    const facts = read([lines[4]!, ...lines.slice(7)])
    expect(facts.about).toBeUndefined()
    expect(facts.dated).toBeUndefined()
  })

  test('two authors are two, a company none', () => {
    const facts = read([lines[4]!, 'Author(s): Magao Itsuka, Rei Abe'])
    expect(facts.about).toEqual(['author|Magao Itsuka', 'author|Rei Abe'])
  })
})
