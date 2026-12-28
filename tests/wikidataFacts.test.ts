import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { createSparqlClient } from '../src/libs/images/wikidata/client.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../src/libs/images/wikidata/state.js'
import {
  assertLocalDatabase,
  parseArgs,
} from '../src/libs/wikidata-facts/args.js'
import { FILLS, buildFillQuery } from '../src/libs/wikidata-facts/fill.js'
import { runFacts } from '../src/libs/wikidata-facts/run.js'
import type { Entity, FactsStore } from '../src/types/wikidataFacts.js'
import { q, startSparql } from './wikidataFactsFixtures.js'

const entity = (id: number, more: Partial<Entity> = {}): Entity => ({
  id,
  malId: id,
  anilistId: null,
  current: {},
  ...more,
})

/** In-memory store with the fill-only contract of the SQL. */
const memory = (entities: Entity[]) => {
  const writes: [string, number, string | number][] = []
  const store: FactsStore = {
    load: async () => entities,
    fill: async (kind, field, rows) => {
      const done = rows.filter((row) => {
        const target = entities.find((e) => e.id === row.id)
        if (!target || target.current[field]) return false
        target.current[field] = String(row.value)
        writes.push([`${kind}.${field}`, row.id, row.value])
        return true
      })
      return done.length
    },
  }
  return { store, writes }
}

const run = async (
  kind: 'staff' | 'character' | 'producer',
  entities: Entity[],
  answer: (query: string) => Record<string, string>[],
  options: { dry?: boolean } = {}
) => {
  const server = await startSparql(answer)
  const cache = createJsonStore(mkdtempSync(join(tmpdir(), 'wdf-')))
  const processed = await createProcessedSet(cache)
  const { store, writes } = memory(entities)
  const deps = {
    client: createSparqlClient({ http: server.http, store: cache, gapMs: 0 }),
    store,
    processed,
    dry: options.dry ?? false,
  }
  const report = await runFacts([kind], deps)
  return {
    report: report[kind]!,
    writes,
    queries: server.queries,
    again: () => runFacts([kind], deps),
    stop: server.stop,
  }
}

const full = (item: string, id: string) => ({
  item: q(item),
  id,
  gender: q('Q6581072'),
  birth: '1998-04-03T00:00:00Z',
  birthPrecision: '11',
})

describe('runFacts', () => {
  test('fills only empty fields and counts per field', async () => {
    const r = await run(
      'staff',
      [entity(1, { current: { gender: 'Male' } })],
      () => [full('Q1', '1')]
    )
    r.stop()
    expect(r.writes.map((w) => w[0]).sort()).toEqual([
      'staff.birthday',
      'staff.date_of_birth',
    ])
    expect(r.report.fields.gender).toEqual({
      found: 1,
      filled: 0,
      skipped: 1,
      ambiguous: 0,
    })
    expect(r.report.fields.birthday?.filled).toBe(1)
  })

  test('a year-only date never becomes a full date', async () => {
    const r = await run('staff', [entity(1)], () => [
      {
        item: q('Q1'),
        id: '1',
        birth: '1998-01-01T00:00:00Z',
        birthPrecision: '9',
      },
    ])
    r.stop()
    expect(r.writes).toEqual([['staff.birthday', 1, '1998']])
    expect(r.report.fields.date_of_birth?.skipped).toBe(1)
  })

  test('MAL and AniList ids on different items: skip and report', async () => {
    const r = await run(
      'staff',
      [entity(1, { anilistId: 90 }), entity(2, { anilistId: 91 })],
      (query) =>
        query.includes('P4084')
          ? [full('Q1', '1'), full('Q2', '2')]
          : [full('Q7', '90'), full('Q2', '91')]
    )
    r.stop()
    expect(r.report.conflicts).toEqual([1])
    expect([...new Set(r.writes.map((w) => w[1]))]).toEqual([2])
  })

  test('one id on several items: skip and report', async () => {
    const r = await run('staff', [entity(1)], () => [
      full('Q1', '1'),
      full('Q9', '1'),
    ])
    r.stop()
    expect(r.writes).toEqual([])
    expect(r.report.ambiguousIds).toEqual([1])
  })

  test('the AniList id alone matches an entity without a MAL id', async () => {
    const r = await run(
      'character',
      [entity(1_000_000_090, { malId: null, anilistId: 90 })],
      () => [full('Q1', '90')]
    )
    r.stop()
    const details = r.queries.filter((query) => query.includes('VALUES'))
    expect(details).toHaveLength(1)
    expect(details[0]).toContain('P11736')
    expect(r.writes).toContainEqual([
      'character.gender',
      1_000_000_090,
      'Female',
    ])
  })

  test('several distinct values for a field are ambiguous', async () => {
    const r = await run('staff', [entity(1)], () => [
      { item: q('Q1'), id: '1', gender: q('Q6581097') },
      { item: q('Q1'), id: '1', gender: q('Q6581072') },
    ])
    r.stop()
    expect(r.writes).toEqual([])
    expect(r.report.fields.gender?.ambiguous).toBe(1)
  })

  test('character: blood type, height in cm, month-day only reported', async () => {
    const r = await run(
      'character',
      [entity(5), entity(6)],
      (query): Record<string, string>[] =>
        query.includes('P4085')
          ? [
              {
                item: q('Q5'),
                id: '5',
                blood: 'blood type AB',
                height: '1.8',
                unit: q('Q11573'),
              },
              { item: q('Q6'), id: '6', monthDay: q('Q2550') },
            ]
          : []
    )
    r.stop()
    expect(r.writes).toEqual([
      ['character.blood_type', 5, 'AB'],
      ['character.height', 5, 180],
    ])
    expect(r.report.skippedReasons).toMatchObject({ month_day_only: 1 })
  })

  test('producer: inception becomes established', async () => {
    const r = await run('producer', [entity(11)], () => [
      {
        item: q('Q11'),
        id: '11',
        inception: '1975-06-14T00:00:00Z',
        inceptionPrecision: '11',
      },
    ])
    r.stop()
    expect(r.queries[0]).toContain('P11490')
    expect(r.writes).toEqual([['producer.established', 11, 'Jun 14, 1975']])
  })

  test('dry run writes nothing and leaves no resume mark', async () => {
    const r = await run('staff', [entity(1)], () => [full('Q1', '1')], {
      dry: true,
    })
    expect(r.writes).toEqual([])
    expect(r.report.fields.gender?.filled).toBe(1)
    const next = await r.again()
    r.stop()
    expect(next.staff?.targets).toBe(1)
  })

  test('idempotent: a second run has nothing left to fill', async () => {
    const r = await run('staff', [entity(1)], () => [full('Q1', '1')])
    const next = await r.again()
    r.stop()
    expect(next.staff?.targets).toBe(0)
    expect(r.writes).toHaveLength(3)
  })
})

describe('SQL and guards', () => {
  const render = (query: ReturnType<typeof sql>) =>
    new PgDialect().sqlToQuery(query).sql

  test('the UPDATE itself guards empty values', () => {
    const text = render(
      buildFillQuery(FILLS.staff.gender!, [{ id: 1, value: 'Male' }])
    )
    expect(text).toContain("t.gender IS NULL OR t.gender::text = ''")
  })

  test('producer writes require an anime company', () => {
    const text = render(
      buildFillQuery(FILLS.producer.established!, [{ id: 1, value: '1975' }])
    )
    expect(text).toContain('EXISTS (SELECT 1 FROM anime_producer')
  })

  test('a non-local database host is refused unless allowed', () => {
    const local = 'postgres://u:p@127.0.0.1:5432/x'
    expect(() => assertLocalDatabase(local, false)).not.toThrow()
    expect(() =>
      assertLocalDatabase('postgres://u:p@db.example.com/x', false)
    ).toThrow()
    expect(() =>
      assertLocalDatabase(`${local}?host=db.example.com`, false)
    ).toThrow()
    expect(() =>
      assertLocalDatabase('postgres://u:p@db.example.com/x', true)
    ).not.toThrow()
  })

  test('arguments', () => {
    expect(
      parseArgs(['--dry', '--limit', '200', '--only', 'staff'])
    ).toMatchObject({
      dry: true,
      limit: 200,
      only: ['staff'],
    })
    expect(() => parseArgs(['--limit', '0'])).toThrow()
    expect(() => parseArgs(['--only', 'anime'])).toThrow()
  })
})
