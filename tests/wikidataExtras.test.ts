import { describe, expect, test } from 'bun:test'
import { cleanUrl, linksOf } from '../src/libs/wikidata-facts/extras/links.js'
import { parseExtras } from '../src/libs/wikidata-facts/extras/parse.js'
import { buildExtrasQuery } from '../src/libs/wikidata-facts/extras/query.js'
import { runExtras } from '../src/libs/wikidata-facts/extras/run.js'
import type { ExtraEntity, ExtrasStore } from '../src/types/wikidataExtras.js'
import { bindings, q } from './wikidataFactsFixtures.js'

const entity = (
  id: number,
  current: ExtraEntity['current'] = {},
  more: Partial<ExtraEntity> = {}
): ExtraEntity => ({
  id,
  name: `e${id}`,
  malId: id,
  anilistId: null,
  current,
  storedBirthday: null,
  shared: false,
  ...more,
})

type Row = Record<string, string>
const row = (id: number, prop: string, value: string, more: Row = {}): Row => ({
  id: String(id),
  item: q(`Q${id}`),
  prop,
  value,
  ...more,
})
const time = (id: number, prop: string, value: string, precision: number) =>
  row(id, prop, value, { precision: String(precision) })

const run = async (
  kind: 'artist' | 'staff' | 'producer',
  entities: ExtraEntity[],
  rows: Row[],
  dry = false
) => {
  const fills: Record<string, unknown[]> = {}
  const links: unknown[] = []
  const done = new Set<string>()
  const store: ExtrasStore = {
    load: async (asked) => (asked === kind ? entities : []),
    fill: async (_kind, field, values) => {
      fills[field] = values
      return values.length
    },
    addLinks: async (_kind, values) => {
      links.push(...values)
      return values.length
    },
  }
  const report = await runExtras([kind], {
    store,
    client: { query: async () => bindings(rows) },
    processed: {
      has: (key: string) => done.has(key),
      add: (key: string) => void done.add(key),
      size: () => done.size,
      save: async () => {},
    },
    dry,
    fresh: false,
  })
  return { report: report[kind]!, fills, links, done }
}

const PERSON = q('Q5')

describe('links', () => {
  test('http(s) only, without tracking parameters or dead archives', () => {
    expect(cleanUrl('https://a.jp/x?utm_source=1&id=2&fbclid=3#top')).toBe(
      'https://a.jp/x?id=2'
    )
    expect(cleanUrl('ftp://a.jp/')).toBeNull()
    expect(cleanUrl('javascript:alert(1)')).toBeNull()
    expect(cleanUrl('https://user:pw@a.jp/')).toBeNull()
    expect(cleanUrl('https://web.archive.org/web/1/https://a.jp')).toBeNull()
  })

  test('builds known profiles from handles and rejects odd ones', () => {
    const links = linksOf([
      ['x', 'some_one'],
      ['x', 'bad handle'],
      ['youtube', `UC${'a'.repeat(22)}`],
      ['wikipedia_ja', 'https://ja.wikipedia.org/wiki/X'],
      ['wikipedia_en', 'https://en.wikipedia.org/wiki/X'],
      ['website', 'https://a.jp/'],
      ['website', 'http://a.jp'],
    ])
    expect(links).toEqual([
      { site: 'Official website', url: 'https://a.jp/', type: 'INFO' },
      { site: 'X', url: 'https://x.com/some_one', type: 'SOCIAL' },
      {
        site: 'YouTube',
        url: `https://www.youtube.com/channel/UC${'a'.repeat(22)}`,
        type: 'SOCIAL',
      },
      {
        site: 'Wikipedia',
        url: 'https://en.wikipedia.org/wiki/X',
        type: 'INFO',
      },
    ])
  })
})

test('the query asks exact ids and no image property', () => {
  for (const kind of ['artist', 'staff', 'producer'] as const) {
    const query = buildExtrasQuery(kind, 'mal', [1, 2])
    expect(query).toContain('VALUES ?id { "1" "2" }')
    expect(query).not.toMatch(/P18\b|P154\b/)
  }
  expect(
    parseExtras(bindings([row(9, 'country', 'JP')]), new Set([1])).size
  ).toBe(0)
})

describe('artists', () => {
  test('a person: kind, citizenship, birthday, links', async () => {
    const { fills, links, done } = await run(
      'artist',
      [entity(1)],
      [
        row(1, 'class', PERSON),
        row(1, 'citizenship', 'JP'),
        row(1, 'origin', 'US'),
        time(1, 'birth', '1990-05-00T00:00:00Z', 10),
        time(1, 'formed', '2001-01-01T00:00:00Z', 9),
        row(1, 'x', 'abc'),
      ]
    )
    expect(fills).toEqual({
      kind: [{ id: 1, value: 'person' }],
      country: [{ id: 1, value: 'JP' }],
      birthday: [{ id: 1, value: '1990-05' }],
    })
    expect(links).toEqual([
      { id: 1, site: 'X', url: 'https://x.com/abc', type: 'SOCIAL' },
    ])
    expect([...done]).toEqual(['extra:artist:1'])
  })

  test('a group: origin and formed date with its precision', async () => {
    const { fills } = await run(
      'artist',
      [entity(1)],
      [
        row(1, 'class', q('Q215380'), { extra: 'group' }),
        row(1, 'origin', 'JP'),
        time(1, 'formed', '2001-01-01T00:00:00Z', 9),
        time(1, 'birth', '1990-05-04T00:00:00Z', 11),
      ]
    )
    expect(fills).toEqual({
      kind: [{ id: 1, value: 'group' }],
      country: [{ id: 1, value: 'JP' }],
      formed_date: [{ id: 1, value: '2001-01-01' }],
      formed_precision: [{ id: 1, value: 'year' }],
    })
  })

  test('skips filled columns, conflicts and several values', async () => {
    const { fills, report } = await run(
      'artist',
      [entity(1, { kind: 'person' }, { storedBirthday: '1980-01-01' })],
      [
        row(1, 'class', PERSON),
        row(1, 'citizenship', 'JP'),
        row(1, 'citizenship', 'US'),
        time(1, 'birth', '1990-05-04T00:00:00Z', 11),
      ]
    )
    expect(fills).toEqual({})
    expect(report.fields.country?.ambiguous).toBe(1)
    expect(report.reasons).toMatchObject({ already_set: 1, conflict: 1 })
  })
})

test('staff: birthplace, blood type, a human height', async () => {
  const { fills, report } = await run(
    'staff',
    [entity(1), entity(2)],
    [
      row(1, 'birthplace', 'Nerima', { extra: 'Japan' }),
      row(1, 'blood', 'blood type A'),
      row(1, 'height', '1.6', { extra: q('Q11573') }),
      row(2, 'height', '16', { extra: q('Q11573') }),
    ]
  )
  expect(fills).toEqual({
    birthplace: [{ id: 1, value: 'Nerima, Japan' }],
    blood_type: [{ id: 1, value: 'A' }],
    height: [{ id: 1, value: 160 }],
  })
  expect(report.reasons).toMatchObject({ unusable_height: 1 })
})

test('studios: website goes to its column, not to the links', async () => {
  const { fills, links } = await run(
    'producer',
    [entity(1)],
    [
      row(1, 'website', 'https://studio.jp/?utm_medium=x'),
      row(1, 'country', 'JP'),
      row(1, 'wikipedia_en', 'https://en.wikipedia.org/wiki/S'),
    ]
  )
  expect(fills).toEqual({
    website: [{ id: 1, value: 'https://studio.jp/' }],
    country: [{ id: 1, value: 'JP' }],
  })
  expect(links).toHaveLength(1)
})

test('an id shared with a magazine gets nothing at all', async () => {
  const { fills, links, report } = await run(
    'producer',
    [entity(1, {}, { shared: true })],
    [
      row(1, 'website', 'https://studio.jp/'),
      row(1, 'country', 'JP'),
      row(1, 'x', 'studio'),
    ]
  )
  expect(fills).toEqual({})
  expect(links).toEqual([])
  expect(report.reasons).toEqual({ shared_id: 1 })
})

test('a profile claimed by two people is stored for neither', async () => {
  const people = {
    // Artist 900 is the person of staff 1: one claimant.
    artist: [entity(900, {}, { malId: 1 })],
    staff: [entity(1), entity(2)],
    producer: [],
  }
  const links: unknown[] = []
  const rows = [
    row(1, 'x', 'own'),
    row(1, 'instagram', 'Agency'),
    row(2, 'instagram', 'agency'),
    row(1, 'wikipedia_en', 'https://en.wikipedia.org/wiki/Unit'),
    row(2, 'wikipedia_en', 'https://en.wikipedia.org/wiki/Unit'),
  ]
  const out = await runExtras(['staff'], {
    store: {
      load: async (kind) => people[kind],
      fill: async () => 0,
      addLinks: async (_kind, values) => {
        links.push(...values)
        return values.length
      },
    },
    client: { query: async () => bindings(rows) },
    processed: {
      has: () => false,
      add: () => {},
      size: () => 0,
      save: async () => {},
    },
    dry: false,
    fresh: false,
  })
  expect(links.map((l) => (l as { url: string }).url)).toEqual([
    'https://x.com/own',
    'https://en.wikipedia.org/wiki/Unit',
    'https://en.wikipedia.org/wiki/Unit',
  ])
  expect(out.staff?.reasons.shared_profile).toBe(2)
})

test('two items for one id are skipped; a dry run writes nothing', async () => {
  const two = await run(
    'producer',
    [entity(1)],
    [row(1, 'country', 'JP'), { ...row(1, 'country', 'JP'), item: q('Q99') }]
  )
  expect(two.fills).toEqual({})
  expect(two.report.ambiguousIds).toEqual([1])
  const dry = await run(
    'producer',
    [entity(1)],
    [row(1, 'country', 'JP')],
    true
  )
  expect(dry.fills).toEqual({})
  expect(dry.done.size).toBe(0)
  expect(dry.report.fields.country?.filled).toBe(1)
})
