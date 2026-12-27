import { describe, expect, test } from 'bun:test'
import {
  buildFollowSql,
  buildFollowUndoSql,
} from '../../src/libs/images/artists/follow-merge.js'

describe('follow-merge SQL', () => {
  test('only adds: no write to artist, no delete, no fixed list', () => {
    const sql = buildFollowSql()
    expect(sql).not.toMatch(/UPDATE artist\s|DELETE FROM/)
    expect(sql).not.toMatch(/INSERT INTO \w+ VALUES/)
    expect(sql).toContain("SET LOCAL lock_timeout = '3s'")
  })
  test('the undo works from the ledger and matches id and name', () => {
    const sql = buildFollowUndoSql()
    expect(sql).not.toMatch(/UPDATE artist\s|INSERT INTO/)
    expect(sql.match(/a\.name = l\.name/g)).toHaveLength(3)
  })
})
