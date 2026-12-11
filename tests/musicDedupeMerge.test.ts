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

describe('mergeGroup streams', () => {
  const link = (music_id: number, url: string, external_id: string | null) => ({
    music_id,
    provider: 'amazon',
    url,
    external_id,
    country: 'US',
  })
  const run = async (rows: ReturnType<typeof link>[]) => {
    const updates: { text: string; params: unknown[] }[] = []
    const tx = {
      execute: async (q: SQL) => {
        const { sql: text, params } = dialect.sqlToQuery(q)
        const flatText = flat(text)
        if (/FOR UPDATE/.test(flatText)) {
          return { rows: [{ id: 1 }, { id: 2 }], rowCount: 2 }
        }
        if (/^SELECT music_id, provider/.test(flatText)) {
          return { rows, rowCount: rows.length }
        }
        if (/^UPDATE music_stream SET url/.test(flatText)) {
          updates.push({ text: flatText, params })
        }
        return { rows: [], rowCount: 0 }
      },
    }
    await mergeGroup(tx as never, group)
    return updates
  }

  test('direct album link with external_id replaces a search URL', async () => {
    const updates = await run([
      link(1, 'https://www.amazon.com/s?k=lost+in+paradise', null),
      link(2, 'https://music.amazon.com/albums/B0ABC', 'B0ABC'),
    ])
    expect(updates).toHaveLength(1)
    expect(updates[0]?.params).toContain(
      'https://music.amazon.com/albums/B0ABC'
    )
    expect(updates[0]?.params).toContain('B0ABC')
  })

  test('tie keeps the survivor row', async () => {
    const updates = await run([
      link(1, 'https://music.amazon.com/albums/A', 'A'),
      link(2, 'https://music.amazon.com/albums/B', 'B'),
    ])
    expect(updates).toHaveLength(0)
  })

  test('external_id beats a direct URL without one', async () => {
    const updates = await run([
      link(1, 'https://music.amazon.com/albums/A', null),
      link(2, 'https://music.amazon.com/albums/B', 'B'),
    ])
    expect(updates).toHaveLength(1)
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
