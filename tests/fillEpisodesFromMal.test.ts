import { describe, expect, test } from 'bun:test'
import {
  filterCondition,
  normalizeTitlesSql,
  parseFillArgs,
  targetsSql,
} from '../src/scripts/fillEpisodesFromMal.js'

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

describe('parseFillArgs', () => {
  test('no args means no filter', () => {
    expect(parseFillArgs([])).toEqual({})
  })

  test('parses and dedupes --mal-id and reads --from-table', () => {
    expect(
      parseFillArgs(['--mal-id', '1, 5,5,20', '--from-table', 'backfill.ids'])
    ).toEqual({ malIds: [1, 5, 20], fromTable: 'backfill.ids' })
  })

  test('rejects bad ids, bad table refs and unknown flags', () => {
    expect(() => parseFillArgs(['--mal-id', '1;DROP'])).toThrow('--mal-id')
    expect(() => parseFillArgs(['--mal-id', '0'])).toThrow('--mal-id')
    expect(() => parseFillArgs(['--from-table', 'ids'])).toThrow('--from-table')
    expect(() => parseFillArgs(['--from-table', 'a.b; DROP'])).toThrow()
    expect(() => parseFillArgs(['--mal-id'])).toThrow('requiere')
    expect(() => parseFillArgs(['--nope'])).toThrow('desconocido')
  })
})

describe('filter SQL', () => {
  test('without a filter the global behavior is unchanged', () => {
    expect(filterCondition('a.mal_id', {})).toBe('')
    const targets = squash(targetsSql({}))
    expect(targets).not.toContain(' IN (')
    expect(targets).toContain('ORDER BY a.mal_id')
    expect(squash(normalizeTitlesSql({}))).toBe(
      "UPDATE episode SET title = 'Episode ' || lpad(number::text, 2, '0') WHERE (title = '' OR title LIKE 'Episode %')"
    )
  })

  test('--mal-id restricts targets and title rewrites', () => {
    const filters = { malIds: [1, 5] }
    expect(squash(targetsSql(filters))).toContain('AND a.mal_id IN (1, 5)')
    expect(squash(normalizeTitlesSql(filters))).toContain(
      "LIKE 'Episode %') AND anime_id IN (1, 5)"
    )
  })

  test('--from-table uses a quoted schema.table subquery on anime_id', () => {
    const filters = { fromTable: 'backfill.my_ids' }
    expect(squash(targetsSql(filters))).toContain(
      'AND a.mal_id IN (SELECT anime_id FROM "backfill"."my_ids")'
    )
    expect(squash(normalizeTitlesSql(filters))).toContain(
      'AND anime_id IN (SELECT anime_id FROM "backfill"."my_ids")'
    )
  })

  test('both filters combine with AND', () => {
    expect(filterCondition('a.mal_id', { malIds: [3], fromTable: 's.t' })).toBe(
      'a.mal_id IN (3) AND a.mal_id IN (SELECT anime_id FROM "s"."t")'
    )
  })
})
