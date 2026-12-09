import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq, getTableColumns } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { Pool } from 'pg'
import { CONFIG } from '../src/config/config.js'
import { miruroTitle } from '../src/schemas/miruro.js'

/**
 * Contrato de la tabla staging `miruro_title` (fuente Miruro, T1):
 * 1. Metadata del schema Drizzle (unit, sin DB): nombres SQL, tipos,
 *    nullabilidad y los unique indexes de identidad.
 * 2. Round-trip real contra un Postgres desechable migrado desde `./drizzle`
 *    (gated con RUN_DB_TESTS=1, convención de los otros integration tests).
 */

const RUN = Boolean(process.env.RUN_DB_TESTS)
const DB_NAME = 'miruro_schema_test'
const BASE = CONFIG.DATABASE_URL
const adminUrl = BASE.replace(/\/[^/]+$/, '/postgres')
const testUrl = BASE.replace(/\/[^/]+$/, `/${DB_NAME}`)

let pool: Pool
let db: ReturnType<typeof drizzle>

beforeAll(async () => {
  if (!RUN) return

  const admin = new Pool({ connectionString: adminUrl })
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${DB_NAME}`)
  await admin.end()

  pool = new Pool({ connectionString: testUrl })
  // Los índices trgm de los sinónimos (0000/0009) requieren la extensión,
  // igual que en los otros tests de integración.
  await pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm')
  await migrate(drizzle(pool), { migrationsFolder: './drizzle' })
  db = drizzle(pool)
})

afterAll(async () => {
  if (!RUN) return
  await pool.end()
  const admin = new Pool({ connectionString: adminUrl })
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`)
  await admin.end()
})

describe('miruroTitle: metadata del schema (sin DB)', () => {
  const columns = getTableColumns(miruroTitle)
  const config = getTableConfig(miruroTitle)

  test('la tabla SQL se llama miruro_title con id serial PK', () => {
    expect(config.name).toBe('miruro_title')
    expect(columns.id).toMatchObject({
      name: 'id',
      columnType: 'PgSerial',
      notNull: true,
      primary: true,
    })
  })

  test('token es text NOT NULL (alias opaco de ruteo, nunca sintetizado)', () => {
    expect(columns.token).toMatchObject({
      name: 'token',
      columnType: 'PgText',
      notNull: true,
    })
  })

  test('slug es text NOT NULL', () => {
    expect(columns.slug).toMatchObject({
      name: 'slug',
      columnType: 'PgText',
      notNull: true,
    })
  })

  test('anilistId es la columna de identidad: integer NOT NULL', () => {
    expect(columns.anilistId).toMatchObject({
      name: 'anilist_id',
      columnType: 'PgInteger',
      notNull: true,
    })
  })

  test('malId es integer opcional', () => {
    expect(columns.malId).toMatchObject({
      name: 'mal_id',
      columnType: 'PgInteger',
      notNull: false,
    })
  })

  test('subCount y dubCount son integer NOT NULL (disponibilidad por conteos)', () => {
    expect(columns.subCount).toMatchObject({
      name: 'sub_count',
      columnType: 'PgInteger',
      notNull: true,
    })
    expect(columns.dubCount).toMatchObject({
      name: 'dub_count',
      columnType: 'PgInteger',
      notNull: true,
    })
  })

  test('domain registra el dominio de captura: text NOT NULL', () => {
    expect(columns.domain).toMatchObject({
      name: 'domain',
      columnType: 'PgText',
      notNull: true,
    })
  })

  test('fetchedAt es timestamptz NOT NULL con default now()', () => {
    expect(columns.fetchedAt).toMatchObject({
      name: 'fetched_at',
      columnType: 'PgTimestamp',
      notNull: true,
      hasDefault: true,
    })
    expect((columns.fetchedAt as { withTimezone?: boolean }).withTimezone).toBe(
      true
    )
  })

  test('token y anilist_id tienen unique indexes independientes', () => {
    const uniques = config.indexes
      .filter((i) => i.config.unique)
      .map((i) => i.config.name)
      .sort()
    expect(uniques).toEqual([
      'miruro_title_anilist_id_unique',
      'miruro_title_token_unique',
    ])
  })
})

const TOKEN = 'o8FU9Se7l1zWPEIo28kel7S1tthb6ldF'

/**
 * drizzle envuelve los errores de la query en `DrizzleQueryError` con la
 * causa pg original en `cause`; el código/constraint viven en la causa.
 */
const asPgError = (err: unknown): { code?: string; constraint?: string } => {
  const cause = (err as { cause?: unknown })?.cause
  return (cause ?? err ?? {}) as { code?: string; constraint?: string }
}

const dupInsert = async (values: {
  token: string
  slug: string
  anilistId: number
  subCount: number
  dubCount: number
  domain: string
}) => {
  try {
    await db.insert(miruroTitle).values(values)
    return null
  } catch (err) {
    return asPgError(err)
  }
}

describe.skipIf(!RUN)('miruro_title: round-trip y unicidad (DB)', () => {
  test('insert + select: defaults y nullable funcionan', async () => {
    const [inserted] = await db
      .insert(miruroTitle)
      .values({
        token: TOKEN,
        slug: 'one-piece',
        anilistId: 21,
        malId: 21,
        subCount: 1180,
        dubCount: 1162,
        domain: 'miruro.tv',
      })
      .returning()

    expect(inserted).toBeDefined()
    if (!inserted) throw new Error('expected inserted miruro_title row')
    expect(inserted.token).toBe(TOKEN)
    expect(inserted.slug).toBe('one-piece')
    expect(inserted.anilistId).toBe(21)
    expect(inserted.malId).toBe(21)
    expect(inserted.subCount).toBe(1180)
    expect(inserted.dubCount).toBe(1162)
    expect(inserted.domain).toBe('miruro.tv')
    expect(inserted.fetchedAt).toBeInstanceOf(Date)

    const [fetched] = await db
      .select()
      .from(miruroTitle)
      .where(eq(miruroTitle.token, TOKEN))
    expect(fetched).toBeDefined()
    if (!fetched) throw new Error('expected fetched miruro_title row')
    expect(fetched.anilistId).toBe(21)
    expect(fetched.fetchedAt).toBeInstanceOf(Date)
  })

  test('UNIQUE(token) rechaza un segundo título con el mismo token', async () => {
    const err = await dupInsert({
      token: TOKEN,
      slug: 'otro-slug',
      anilistId: 999999,
      subCount: 1,
      dubCount: 0,
      domain: 'miruro.tv',
    })
    expect(err).not.toBeNull()
    expect(err?.code).toBe('23505')
    expect(err?.constraint).toBe('miruro_title_token_unique')
  })

  test('UNIQUE(anilist_id) rechaza un segundo título con el mismo anilist_id', async () => {
    const err = await dupInsert({
      token: 'otro-token-opaco',
      slug: 'one-piece-alt',
      anilistId: 21,
      subCount: 10,
      dubCount: 0,
      domain: 'miruro.to',
    })
    expect(err).not.toBeNull()
    expect(err?.code).toBe('23505')
    expect(err?.constraint).toBe('miruro_title_anilist_id_unique')
  })

  test('upsert por token es idempotente: re-ingesta actualiza conteos sin duplicar', async () => {
    const row = {
      token: 'token-upsert-test',
      slug: 'spy-x-family',
      anilistId: 140960,
      subCount: 37,
      dubCount: 24,
      domain: 'miruro.tv',
    }
    await db
      .insert(miruroTitle)
      .values(row)
      .onConflictDoUpdate({
        target: miruroTitle.token,
        set: {
          subCount: row.subCount,
          dubCount: row.dubCount,
          domain: row.domain,
        },
      })
    await db
      .insert(miruroTitle)
      .values({ ...row, subCount: 40 })
      .onConflictDoUpdate({
        target: miruroTitle.token,
        set: { subCount: 40 },
      })

    const rows = await db
      .select()
      .from(miruroTitle)
      .where(eq(miruroTitle.token, row.token))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.subCount).toBe(40)
    expect(rows[0]?.dubCount).toBe(24)
  })
})
