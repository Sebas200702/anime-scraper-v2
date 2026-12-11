import { describe, expect, test } from 'bun:test'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { mergeGroup } from '../src/libs/music/dedupe/merge.js'
import {
  SNAPSHOT_TABLE,
  writeSnapshot,
} from '../src/libs/music/dedupe/snapshot.js'
import type { MergeGroup } from '../src/libs/music/dedupe/types.js'

const dialect = new PgDialect()
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

const fakeTx = (existing: number[], snapshotExists = false) => {
  const seen: string[] = []
  const tx = {
    execute: async (q: SQL) => {
      const text = flat(dialect.sqlToQuery(q).sql)
      seen.push(text)
      if (/FOR UPDATE/.test(text)) {
        return {
          rows: existing.map((id) => ({ id })),
          rowCount: existing.length,
        }
      }
      if (/to_regclass/.test(text)) {
        return { rows: [{ exists: snapshotExists }], rowCount: 1 }
      }
      return { rows: [], rowCount: 2 }
    },
  }
  return { tx, seen }
}

const group: MergeGroup = {
  kind: 'same-anime',
  survivor: 1,
  tracks: [
    {
      id: 1,
      title: 'A',
      type: 'OP',
      artists: ['x'],
      animeIds: [5],
      media: 1,
      streams: 0,
      versions: 0,
    },
    {
      id: 2,
      title: 'A feat. B',
      type: 'OP',
      artists: ['x'],
      animeIds: [5],
      media: 0,
      streams: 0,
      versions: 0,
    },
  ],
}

describe('mergeGroup', () => {
  test('locks rows first, moves children conflict-safe, deletes duplicate last', async () => {
    const { tx, seen } = fakeTx([1, 2])
    const moved = await mergeGroup(tx as never, group)
    expect(seen[0]).toContain('FOR UPDATE')
    const all = seen.join('\n')
    expect(all).toMatch(
      /INSERT INTO anime_music .*ON CONFLICT \(anime_id, music_id\) DO UPDATE/
    )
    expect(all).toMatch(/INSERT INTO music_artist .*ON CONFLICT DO NOTHING/)
    expect(all).toMatch(/UPDATE music_media .*NOT EXISTS/)
    expect(all).toMatch(/UPDATE music_stream .*NOT EXISTS/)
    expect(all).toMatch(/UPDATE music_version SET music_id/)
    expect(all).toMatch(/COALESCE\(s\.album, d\.album\)/)
    expect(seen[seen.length - 1]).toMatch(/^DELETE FROM music WHERE id/)
    expect(moved.deleted).toBe(1)
    expect(moved.anime_music).toBe(2)
  })

  test('skips a duplicate that vanished before the lock', async () => {
    const { tx, seen } = fakeTx([1])
    const moved = await mergeGroup(tx as never, group)
    expect(moved.deleted).toBe(0)
    expect(seen.some((s) => s.startsWith('DELETE FROM music '))).toBe(false)
  })
})

describe('writeSnapshot', () => {
  test('fails instead of overwriting an existing snapshot', async () => {
    const { tx } = fakeTx([], true)
    await expect(writeSnapshot(tx as never, [1, 2])).rejects.toThrow(
      /already exists/
    )
  })
  test('creates the table and snapshots music and every child table', async () => {
    const { tx, seen } = fakeTx([], false)
    await writeSnapshot(tx as never, [1, 2])
    const all = seen.join('\n')
    expect(all).toContain(`CREATE TABLE ${SNAPSHOT_TABLE}`)
    for (const t of [
      'music',
      'anime_music',
      'music_artist',
      'music_media',
      'music_stream',
      'music_version',
    ]) {
      expect(all).toContain(`'${t}'`)
    }
    expect(all).not.toMatch(/DROP|TRUNCATE/)
  })
})
