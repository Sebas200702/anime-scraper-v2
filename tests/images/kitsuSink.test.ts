import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { db } from '../../src/libs/db.js'
import {
  fillMangaKitsuIds,
  saveMangaMedia,
} from '../../src/libs/images/kitsu/sink.js'

const dialect = new PgDialect()
const seen: { sql: string; params: unknown[] }[] = []
const target = db as unknown as Record<string, unknown>
let original: unknown

beforeEach(() => {
  seen.length = 0
  original = target.execute
  target.execute = async (q: SQL) => {
    const built = dialect.sqlToQuery(q)
    seen.push({ sql: built.sql.replace(/\s+/g, ' '), params: built.params })
    return { rows: [], rowCount: 2 }
  }
})
afterEach(() => {
  target.execute = original
})

describe('kitsu manga writes', () => {
  test('manga media never overwrites and drops placeholder URLs', async () => {
    const saved = await saveMangaMedia([
      {
        mangaId: 1,
        mediaType: 'cover',
        src: 'https://media.kitsu.app/a.jpg',
        size: 'original',
      },
      {
        mangaId: 2,
        mediaType: 'cover',
        src: 'https://cdn.myanimelist.net/images/questionmark_23.gif',
        size: null,
      },
    ])
    expect(saved).toBe(2)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.sql).toContain(
      'ON CONFLICT (manga_id, media_type, src) DO NOTHING'
    )
    expect(seen[0]?.params).toContain('https://media.kitsu.app/a.jpg')
    expect(seen[0]?.params).not.toContain(
      'https://cdn.myanimelist.net/images/questionmark_23.gif'
    )
    expect(seen[0]?.params).toContain('kitsu')
    expect(seen[0]?.params).toContain(15)
  })

  test('only placeholders: no query at all', async () => {
    expect(
      await saveMangaMedia([
        {
          mangaId: 2,
          mediaType: 'cover',
          src: 'https://cdn.myanimelist.net/images/questionmark_23.gif',
          size: null,
        },
      ])
    ).toBe(0)
    expect(seen).toHaveLength(0)
  })

  test('kitsu_id is only filled where NULL', async () => {
    await fillMangaKitsuIds([{ mangaId: 1, kitsuId: 8 }])
    expect(seen[0]?.sql).toContain('WHERE manga_external_ids.kitsu_id IS NULL')
    expect(await fillMangaKitsuIds([])).toBe(0)
  })
})
