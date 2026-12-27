import { describe, expect, test } from 'bun:test'
import {
  buildCleanupSql,
  buildLocalFixSql,
  buildUndoSql,
} from '../../src/libs/images/foreignArtworkCleanup/sql.js'
import {
  insertValues,
  literal,
} from '../../src/libs/images/foreignArtworkCleanup/sqlText.js'
import { notIdentitySkip } from '../../src/repositories/tasks/identitySkip.js'

const plan = {
  media: [{ animeId: 1, mediaType: 'poster', source: 'tvdb', src: "a'b\\c" }],
  ids: [
    {
      animeId: 32281,
      provider: 'tvdb' as const,
      oldId: 341,
      newId: 197,
      newKind: 'movie' as const,
      stored: true,
    },
  ],
  thumbs: [],
  titles: [{ animeId: 3, number: 1, title: "The Devil's Trap" }],
}

describe('sql text', () => {
  test('escapes quotes and keeps backslashes', () => {
    expect(literal("Frieren's \\ 'end'")).toBe("'Frieren''s \\ ''end'''")
    expect(literal(null)).toBe('NULL')
    expect(literal(5)).toBe('5')
  })
  test('rejects a value that would close a dollar-quoted block', () => {
    expect(() => literal('x $foreign$ y')).toThrow()
  })
  test('rejects NUL', () => {
    expect(() => literal('a\0')).toThrow()
  })
  test('chunks inserts and emits nothing when empty', () => {
    expect(insertValues('t', [])).toBe('')
    expect(
      insertValues(
        't',
        Array.from({ length: 501 }, (_, i) => [i])
      ).match(/INSERT INTO t/g)
    ).toHaveLength(2)
  })
})

describe('cleanup and undo files', () => {
  const cleanup = buildCleanupSql(plan)
  test('is one transaction without psql commands', () => {
    for (const text of [cleanup, buildUndoSql()]) {
      expect(text.match(/^BEGIN;$/gm)).toHaveLength(1)
      expect(text.trimEnd().endsWith('COMMIT;')).toBe(true)
      expect(text).not.toMatch(/^\\/m)
    }
  })
  test('matches media by natural key and escapes values', () => {
    expect(cleanup).toContain("(1, 'poster', 'tvdb', 'a''b\\c')")
    expect(cleanup).toContain("'The Devil''s Trap'")
    expect(cleanup).toContain("(32281, 'tvdb', 341, 197, 'movie', true)")
  })
  test('backs up before it changes anything', () => {
    expect(
      cleanup.indexOf('anime_media_foreign_removed_20261226')
    ).toBeLessThan(cleanup.indexOf('DELETE FROM public.anime_media '))
    expect(cleanup).not.toContain('DROP TABLE ingest')
  })
  test('marks rejected tasks so that no timer re-arms them', () => {
    const prefix = notIdentitySkip('t').match(/NOT LIKE '([^%']+)%'/)?.[1]
    expect(prefix).toBe('identity:')
    expect(cleanup).toContain(
      `skip_reason = '${prefix}' || f.provider || ':foreign-artwork'`
    )
  })
})

describe('local fix file', () => {
  const fix = buildLocalFixSql(plan)

  test('undoes, prunes the restored backups, then cleans, in one go', () => {
    expect(fix.match(/^BEGIN;$/gm)).toHaveLength(1)
    const restore = fix.indexOf('INSERT INTO public.anime_media\n')
    const prune = fix.indexOf('DELETE FROM ingest.anime_media_foreign')
    const clean = fix.indexOf('CREATE TEMP TABLE fa_media')
    expect(restore).toBeGreaterThan(-1)
    expect(prune).toBeGreaterThan(restore)
    expect(clean).toBeGreaterThan(prune)
  })

  test('never drops or truncates a backup', () => {
    expect(fix).not.toMatch(/DROP TABLE|TRUNCATE/)
  })
})
