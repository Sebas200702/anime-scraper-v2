import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { db } from '../src/libs/db.js'
import { mediaRepository } from '../src/repositories/media.js'

const dialect = new PgDialect()
const executed: { sql: string; params: unknown[] }[] = []
const inserted: unknown[] = []
let existingRows: object[] = []

const target = db as unknown as Record<string, unknown>
const original: Record<string, unknown> = {}
const patch = (name: string, impl: unknown) => {
  original[name] = target[name]
  target[name] = impl
}

beforeEach(() => {
  executed.length = 0
  inserted.length = 0
  existingRows = []
  patch('execute', async (q: SQL) => {
    const built = dialect.sqlToQuery(q)
    executed.push({ sql: built.sql, params: built.params })
    return { rows: [], rowCount: 0 }
  })
  patch('select', () => ({
    from: () => ({ where: async () => existingRows }),
  }))
  patch('insert', () => ({
    values: (values: unknown) => {
      inserted.push(...[values].flat())
      const result = {
        returning: async () => [values].flat().map((_, i) => ({ id: i + 1 })),
      }
      return { ...result, onConflictDoNothing: () => result }
    },
  }))
})

afterEach(() => {
  for (const [name, fn] of Object.entries(original)) target[name] = fn
})

const logo = (src: string, language?: string | null) => ({
  entityType: 'anime' as const,
  entityId: 1,
  mediaType: 'clearlogo',
  src,
  size: 'default',
  language,
})

describe('mediaRepository.saveMedia language (S3)', () => {
  test('inserta language en filas de anime (null si falta)', async () => {
    await mediaRepository.saveMedia(
      [logo('https://t/a.png', 'eng'), logo('https://t/b.png')],
      'tvdb'
    )
    expect(inserted).toMatchObject([
      { animeId: 1, src: 'https://t/a.png', language: 'eng' },
      { animeId: 1, src: 'https://t/b.png', language: null },
    ])
  })

  test('reconcilia language en filas ya presentes con IS DISTINCT FROM', async () => {
    existingRows = [
      { entityId: 1, mediaType: 'clearlogo', src: 'https://t/a.png' },
    ]
    await mediaRepository.saveMedia([logo('https://t/a.png', 'jpn')], 'tvdb')
    expect(inserted).toHaveLength(0)
    expect(executed).toHaveLength(1)
    expect(executed[0]?.sql).toContain('COALESCE(v.language, ')
    expect(executed[0]?.sql).toContain('IS DISTINCT FROM COALESCE(v.language')
    expect(executed[0]?.params).toContain('jpn')
  })

  test('language entrante NULL no borra el language almacenado', async () => {
    existingRows = [
      { entityId: 1, mediaType: 'clearlogo', src: 'https://t/a.png' },
    ]
    await mediaRepository.saveMedia([logo('https://t/a.png', null)], 'ani.zip')
    expect(executed).toHaveLength(1)
    const text = executed[0]?.sql ?? ''
    expect(text).toMatch(/language\s*=\s*COALESCE\(v\.language, /)
    expect(text).toMatch(/IS DISTINCT FROM COALESCE\(v\.language, /)
    expect(text).not.toMatch(/language\s*=\s*v\.language/)
  })

  test('nunca envía language a otras tablas (insert ni reconcile)', async () => {
    const character = {
      entityType: 'character' as const,
      entityId: 2,
      mediaType: 'poster',
      src: 'https://c/1.jpg',
      size: null,
      language: 'eng',
    }
    await mediaRepository.saveMedia([character], 'anilist')
    expect(inserted[0]).not.toHaveProperty('language')

    existingRows = [
      { entityId: 2, mediaType: 'poster', src: 'https://c/1.jpg' },
    ]
    executed.length = 0
    await mediaRepository.saveMedia([character], 'anilist')
    expect(executed[0]?.sql).not.toContain('language')
  })
})
