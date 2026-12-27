import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { artTaskKey } from '../../src/repositories/tasks/artTaskKeys.js'
import { rearmHotSql } from '../../src/repositories/tasks/hotRearmSql.js'
import { rearmSkippedSql } from '../../src/repositories/tasks/rearmSkippedSql.js'

describe('artTaskKey', () => {
  const key = (movie: boolean, stored: [string, boolean][] = []) =>
    artTaskKey('tmdb_', 129, movie, new Map(stored))

  test('a show keeps the old key and a movie gets its own', () => {
    expect(key(false)).toBe('tmdb_129')
    expect(key(true)).toBe('tmdb_movie_129')
  })

  test('a stored old key covers only the kind that owns it', () => {
    expect(key(true, [['tmdb_129', true]])).toBeNull()
    expect(key(false, [['tmdb_129', false]])).toBeNull()
    expect(key(true, [['tmdb_129', false]])).toBe('tmdb_movie_129')
    expect(key(false, [['tmdb_129', true]])).toBe('tmdb_show_129')
    expect(key(true, [['tmdb_movie_129', true]])).toBeNull()
  })
})

describe('identity skips are never re-armed on a timer', () => {
  const guard = "not like 'identity:%'"
  const render = (query: Parameters<PgDialect['sqlToQuery']>[0]) =>
    new PgDialect().sqlToQuery(query).sql.toLowerCase()

  test('periodic and hot re-arm both exclude them', () => {
    expect(render(rearmSkippedSql('tmdb'))).toContain(guard)
    expect(
      render(
        rearmHotSql({
          types: [{ taskType: 't', hotSeconds: 60 }],
          limit: 1,
          backoffHours: 1,
        })
      )
    ).toContain(guard)
  })
})
