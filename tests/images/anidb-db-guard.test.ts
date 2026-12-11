import { describe, expect, test } from 'bun:test'
import {
  assertWritableTarget,
  databaseTarget,
} from '../../src/libs/images/anidb/db-guard.js'

const LOCAL = 'postgres://u:pw@localhost:5432/db'
const REMOTE = 'postgres://u:s3cret@anidev-db:5432/anime'

describe('anidb write guard', () => {
  test('local target passes with or without the flag, nothing announced', () => {
    expect(assertWritableTarget(LOCAL, false)).toBeNull()
    expect(assertWritableTarget(LOCAL, true)).toBeNull()
  })

  test('remote target is refused by default and the message names the flag', () => {
    expect(() => assertWritableTarget(REMOTE, false)).toThrow('--allow-remote')
    expect(() => assertWritableTarget(undefined, false)).toThrow(
      '--allow-remote'
    )
  })

  test('remote target with the flag returns host:port, never the password', () => {
    const target = assertWritableTarget(REMOTE, true)
    expect(target).toBe('anidev-db:5432')
    expect(target).not.toContain('s3cret')
    expect(databaseTarget('not a url')).toBe('unknown')
  })

  test('missing DATABASE_URL is rejected even with the flag', () => {
    expect(() => assertWritableTarget(undefined, true)).toThrow('not set')
  })
})
