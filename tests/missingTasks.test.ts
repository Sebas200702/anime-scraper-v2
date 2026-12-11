import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { parseMissingArgs } from '../src/libs/missingTasks/args.js'
import { armTasksSql, candidatesSql } from '../src/libs/missingTasks/sql.js'
import {
  MISSING_TARGETS,
  getMissingTarget,
} from '../src/libs/missingTasks/targets.js'

const dialect = new PgDialect()
const render = (query: ReturnType<typeof candidatesSql>) =>
  dialect.sqlToQuery(query)

describe('missing-field target presets (S3)', () => {
  test('mal-details-missing: studio OR score OR rating OR airing without day', () => {
    const target = getMissingTarget('mal-details-missing')
    const { sql: text } = render(candidatesSql(target, undefined))
    expect(text).toContain("role = 'studio'")
    expect(text).toContain('a.score IS NULL')
    expect(text).toContain('a.rating IS NULL')
    expect(text).toContain("a.status = 'Currently Airing'")
    expect(text).toContain('a.broadcast_day IS NULL')
    expect(text).toContain('ORDER BY a.members DESC NULLS LAST')
    expect(text).not.toContain('LIMIT')
  })

  test('mal-details-refresh: every anime, no predicate', () => {
    const target = getMissingTarget('mal-details-refresh')
    const { sql: text } = render(candidatesSql(target, undefined))
    expect(text).toContain('FROM anime a')
    expect(text).not.toContain('score IS NULL')
  })

  test('both presets target the existing MAL details task identity', () => {
    for (const name of ['mal-details-missing', 'mal-details-refresh']) {
      const target = getMissingTarget(name)
      expect(target.source).toBe('mal')
      expect(target.taskType).toBe('anime_mal_details_hydration')
      expect(target.entityId(42)).toBe('mal_details_42')
      expect(target.payload(42)).toEqual({ animeId: 42 })
    }
  })

  test('every preset declares a non-empty source and task type', () => {
    for (const target of Object.values(MISSING_TARGETS)) {
      expect(target.source.length).toBeGreaterThan(0)
      expect(target.taskType.length).toBeGreaterThan(0)
    }
  })

  test('unknown target throws with the valid names', () => {
    expect(() => getMissingTarget('nope')).toThrow(/mal-details-missing/)
  })

  test('limit is a bound parameter', () => {
    const q = render(candidatesSql(getMissingTarget('mal-details-missing'), 25))
    expect(q.sql).toContain('LIMIT $1')
    expect(q.params).toEqual([25])
  })
})

describe('arm statement', () => {
  test('never touches in_progress and clears lease/skip state', () => {
    const { sql: text } = render(
      armTasksSql({
        source: 'mal',
        taskType: 'anime_mal_details_hydration',
        priority: 15,
        entityIds: ['mal_details_1'],
        total: 1,
        offset: 0,
      })
    )
    expect(text).toContain("t.status <> 'in_progress'")
    expect(text).toContain("status = 'pending'")
    expect(text).toContain('attempts = 0')
    expect(text).toContain('leased_until = NULL')
    expect(text).toContain('skip_reason = NULL')
    expect(text).toContain('WITH ORDINALITY')
  })

  test('claim order follows rank: scheduled_at staggered into the past', () => {
    const q = render(
      armTasksSql({
        source: 'mal',
        taskType: 't',
        priority: 15,
        entityIds: ['a', 'b'],
        total: 10,
        offset: 4,
      })
    )
    expect(q.sql).toContain("interval '1 millisecond'")
    expect(q.params).toContain(10)
    expect(q.params).toContain(4)
  })
})

describe('args', () => {
  test('defaults', () => {
    expect(parseMissingArgs(['--target', 'x'])).toEqual({
      target: 'x',
      dry: false,
      limit: undefined,
    })
  })
  test('--dry and --limit', () => {
    expect(parseMissingArgs(['--target=x', '--dry', '--limit', '100'])).toEqual(
      { target: 'x', dry: true, limit: 100 }
    )
  })
  test('rejects missing target and bad limit', () => {
    expect(() => parseMissingArgs([])).toThrow(/--target/)
    expect(() => parseMissingArgs(['--target', 'x', '--limit', '0'])).toThrow(
      /--limit/
    )
  })
})
