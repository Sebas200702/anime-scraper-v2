import { describe, expect, test } from 'bun:test'
import { mergeDrafts } from '../src/libs/entity-facts/draft.js'
import { buildFactsQuery } from '../src/libs/entity-facts/query.js'
import { draftFromClaims } from '../src/libs/entity-facts/wikidata.js'
import type { ItemClaims } from '../src/types/wikidataExtras.js'

const awards = (rows: [string, string?][]): ItemClaims =>
  new Map([
    [
      'award',
      new Map(
        rows.map(([value, extra]) => [`${value}|${extra}`, { value, extra }])
      ),
    ],
  ])

const facts = (rows: [string, string?][]) =>
  draftFromClaims('staff', 'Q1', awards(rows)).facts

describe('award year and work', () => {
  test('staff and artists ask for both qualifiers', () => {
    for (const kind of ['staff', 'artist'] as const) {
      const q = buildFactsQuery(kind, 'mal', [1])
      expect(q).toContain('P585')
      expect(q).toContain('P1686')
      expect(q).toContain('?extra')
    }
  })

  test('one row per award, entries by year, no duplicates', () => {
    expect(
      facts([
        ['Prize', '2010|Ponyo'],
        ['Prize', '|Porco Rosso'],
        ['Prize', '2003|Spirited Away'],
        ['Prize', '2003|Spirited Away'],
        ['Prize', '2014|'],
        ['Other', '|'],
      ])
    ).toEqual([
      { kind: 'award', value: 'Other', source: 'wikidata' },
      {
        kind: 'award',
        value: 'Prize',
        source: 'wikidata',
        details: [
          { year: 2003, work: 'Spirited Away' },
          { year: 2010, work: 'Ponyo' },
          { year: 2014 },
          { work: 'Porco Rosso' },
        ],
      },
    ])
  })

  test('a work is checked like any value and a bare item id is dropped', () => {
    expect(
      facts([
        ['Prize', '2001|Q123'],
        ['Prize', '|https://x.test'],
        ['Q99', '2002|'],
      ])
    ).toEqual([
      {
        kind: 'award',
        value: 'Prize',
        source: 'wikidata',
        details: [{ year: 2001 }],
      },
    ])
  })

  test('awards are capped at 80, other lists at 20', () => {
    const many = (kind: string) =>
      Array.from({ length: 90 }, (_, i) => ({
        kind,
        value: `${kind} ${i}`,
        source: 'wikidata' as const,
      }))
    const out = mergeDrafts('staff', 'x', [
      { columns: {}, ids: [], links: [], facts: many('award') },
      { columns: {}, ids: [], links: [], facts: many('occupation') },
    ])
    expect(out.facts.filter((f) => f.kind === 'award')).toHaveLength(80)
    expect(out.facts.filter((f) => f.kind === 'occupation')).toHaveLength(20)
  })
})
