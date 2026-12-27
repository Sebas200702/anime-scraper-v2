import { expect, test } from 'bun:test'
import type { Row } from '../../src/libs/musicbrainz/resolve.js'
import { loadSql } from '../../src/libs/musicbrainz/sql.js'
import { undoSql } from '../../src/libs/musicbrainz/undoSql.js'

const row = (id: number, mbid: string): Row => ({
  id,
  name: "O'Mina",
  songs: [],
  match: { status: 'not-found', reason: 'no-name' },
  record: {
    columns: { kind: 'person' },
    aliases: [],
    links: [],
    musicbrainzId: mbid,
    wikidataId: null,
    groups: [],
    members: [],
  },
  wikidataFacts: [],
})

test('fills empty values only, quoted, and never a shared id', () => {
  const sql = loadSql([row(1, 'm1'), row(2, 'shared'), row(3, 'shared')], [])
  expect(sql).toContain("(1, 'O''Mina', 'person')")
  expect(sql).toContain('a.kind IS NULL')
  expect(sql).toContain("(1, 'O''Mina', 'm1')")
  expect(sql).not.toContain("'shared'")
  expect(sql).not.toContain('INSERT INTO artist_member')
  expect(undoSql()).toContain('DROP TABLE musicbrainz_load_journal')
})
