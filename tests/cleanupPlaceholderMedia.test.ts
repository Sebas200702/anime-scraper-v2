import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { db } from '../src/libs/db.js'
import {
  MEDIA_TABLES,
  cleanupPlaceholderMedia,
  placeholderPredicate,
} from '../src/scripts/cleanupPlaceholderMedia.js'
import {
  PLACEHOLDER_URL_PATTERNS,
  isProviderPlaceholderUrl,
} from '../src/shared/imagePlaceholders.js'

const dialect = new PgDialect()
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const seen: { sql: string; params: unknown[]; inTx: boolean }[] = []
let inTx = false

const run = async (q: SQL) => {
  const built = dialect.sqlToQuery(q)
  seen.push({ sql: flat(built.sql), params: built.params, inTx })
  return { rows: [{ n: 3 }], rowCount: 5 }
}

// Asignación directa en vez de `spyOn`: otro test registra un `mock.module`
// global de `libs/db.js` y `spyOn` no soporta esas propiedades.
const target = db as unknown as Record<string, unknown>
const original: Record<string, unknown> = {}
let transactions = 0
const patch = (name: string, impl: unknown) => {
  original[name] = target[name]
  target[name] = impl
}

beforeEach(() => {
  seen.length = 0
  inTx = false
  transactions = 0
  patch('execute', run)
  patch('transaction', async (fn: (tx: unknown) => Promise<unknown>) => {
    transactions += 1
    inTx = true
    try {
      return await fn({ execute: run })
    } finally {
      inTx = false
    }
  })
})

afterEach(() => {
  for (const [name, fn] of Object.entries(original)) target[name] = fn
})

describe('cleanupPlaceholderMedia (S1)', () => {
  test('cubre las siete tablas *_media', () => {
    expect([...MEDIA_TABLES].sort()).toEqual([
      'anime_media',
      'character_media',
      'episode_media',
      'manga_media',
      'music_media',
      'producer_media',
      'staff_media',
    ])
  })

  test('el predicado SQL usa exactamente los patrones del módulo compartido', () => {
    const q = dialect.sqlToQuery(placeholderPredicate())
    expect(flat(q.sql)).toContain('src ~* ANY (ARRAY[')
    expect(q.params).toEqual([...PLACEHOLDER_URL_PATTERNS])
  })

  test('--dry solo cuenta: SELECT por tabla, sin DELETE ni transacción', async () => {
    const counts = await cleanupPlaceholderMedia(true)
    expect(Object.keys(counts).sort()).toEqual([...MEDIA_TABLES].sort())
    expect(Object.values(counts).every((n) => n === 3)).toBe(true)
    expect(seen).toHaveLength(MEDIA_TABLES.length)
    expect(seen.every((q) => q.sql.startsWith('SELECT count(*)'))).toBe(true)
    expect(seen.some((q) => q.sql.includes('DELETE'))).toBe(false)
    expect(transactions).toBe(0)
  })

  test('corrida real: un DELETE por tabla, cada uno en su transacción', async () => {
    const counts = await cleanupPlaceholderMedia(false)
    expect(Object.values(counts).every((n) => n === 5)).toBe(true)
    expect(seen).toHaveLength(MEDIA_TABLES.length)
    for (const [i, table] of MEDIA_TABLES.entries()) {
      expect(seen[i]?.sql).toContain(`DELETE FROM ${table} WHERE src ~*`)
      expect(seen[i]?.inTx).toBe(true)
    }
    expect(transactions).toBe(MEDIA_TABLES.length)
  })

  test('los patrones SQL (sintaxis ARE) coinciden con el detector TS', () => {
    // Postgres no está disponible en unit: se comprueba que los patrones solo
    // usan construcciones comunes a JS y ARE (sin lookahead ni \d/\w propios).
    for (const p of PLACEHOLDER_URL_PATTERNS) {
      expect(p).not.toMatch(/\(\?[=!<]/)
      expect(() => new RegExp(p, 'i')).not.toThrow()
    }
    expect(
      isProviderPlaceholderUrl('https://cdn.myanimelist.net/images/na.gif')
    ).toBe(true)
  })
})
