import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq, getTableColumns } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { Pool } from 'pg'
import { CONFIG } from '../src/config/config.js'
import {
  upsertMiruroEpisode,
  upsertMiruroEpisodeSubtitle,
} from '../src/libs/miruro/miruro-episode-store.js'
import type {
  MiruroEpisodeInsert,
  MiruroEpisodeSubtitleInsert,
} from '../src/libs/miruro/miruro-types.js'
import { miruroEpisode, miruroEpisodeSubtitle } from '../src/schemas/miruro.js'

/**
 * Contract of the staging tables `miruro_episode` + `miruro_episode_subtitle`
 * (T11, S5): 1. Drizzle metadata (unit, no DB): SQL names, types, nullability,
 * the composite unique indexes of the refresh key. 2. Round-trip + idempotent
 * upsert against a disposable Postgres migrated from `./drizzle` (gated with
 * RUN_DB_TESTS=1, repo convention).
 */

const RUN = Boolean(process.env.RUN_DB_TESTS)
const DB_NAME = 'miruro_episode_store_test'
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
  // The trgm indexes of the synonyms (0000/0009) require the extension,
  // same as the other integration tests.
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

describe('miruroEpisode: schema metadata (no DB)', () => {
  const columns = getTableColumns(miruroEpisode)
  const config = getTableConfig(miruroEpisode)

  test('the SQL table is miruro_episode with id serial PK', () => {
    expect(config.name).toBe('miruro_episode')
    expect(columns.id).toMatchObject({
      name: 'id',
      columnType: 'PgSerial',
      notNull: true,
      primary: true,
    })
  })

  test('identity columns are NOT NULL: token, episode_number, audio, provider', () => {
    expect(columns.token).toMatchObject({
      name: 'token',
      columnType: 'PgText',
      notNull: true,
    })
    expect(columns.episodeNumber).toMatchObject({
      name: 'episode_number',
      columnType: 'PgInteger',
      notNull: true,
    })
    expect(columns.audio).toMatchObject({
      name: 'audio',
      columnType: 'PgText',
      notNull: true,
    })
    expect(columns.provider).toMatchObject({
      name: 'provider',
      columnType: 'PgText',
      notNull: true,
    })
  })

  test('serverName is text nullable per the anidev episode_source shape', () => {
    expect(columns.serverName).toMatchObject({
      name: 'server_name',
      columnType: 'PgText',
      notNull: false,
    })
  })

  test('sealedSrc is the durable payload: text NOT NULL', () => {
    expect(columns.sealedSrc).toMatchObject({
      name: 'sealed_src',
      columnType: 'PgText',
      notNull: true,
    })
  })

  test('format is NOT NULL, quality nullable', () => {
    expect(columns.format).toMatchObject({
      name: 'format',
      columnType: 'PgText',
      notNull: true,
    })
    expect(columns.quality).toMatchObject({
      name: 'quality',
      columnType: 'PgText',
      notNull: false,
    })
  })

  test('headers is jsonb nullable', () => {
    expect(columns.headers).toMatchObject({
      name: 'headers',
      columnType: 'PgJsonb',
      notNull: false,
    })
  })

  test('priority is integer NOT NULL default 100', () => {
    expect(columns.priority).toMatchObject({
      name: 'priority',
      columnType: 'PgInteger',
      notNull: true,
      hasDefault: true,
    })
  })

  test('fetchedAt is timestamptz NOT NULL with default now()', () => {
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

  test('the refresh key is the composite unique (token, episode_number, audio, provider, server_name)', () => {
    const uniques = config.indexes.filter((i) => i.config.unique)
    expect(uniques).toHaveLength(1)
    expect(uniques[0]?.config.name).toBe('miruro_episode_row_unique')
    expect(
      uniques[0]?.config.columns.map((c) => ('name' in c ? c.name : undefined))
    ).toEqual(['token', 'episode_number', 'audio', 'provider', 'server_name'])
  })
})

describe('miruroEpisodeSubtitle: schema metadata (no DB)', () => {
  const columns = getTableColumns(miruroEpisodeSubtitle)
  const config = getTableConfig(miruroEpisodeSubtitle)

  test('the SQL table is miruro_episode_subtitle with id serial PK', () => {
    expect(config.name).toBe('miruro_episode_subtitle')
    expect(columns.id).toMatchObject({
      name: 'id',
      columnType: 'PgSerial',
      notNull: true,
      primary: true,
    })
  })

  test('all payload columns are NOT NULL: token, episode_number, provider, language, src', () => {
    const requiredColumns = [
      'token',
      'episodeNumber',
      'provider',
      'language',
      'src',
    ] as const
    for (const column of requiredColumns) {
      expect(columns[column]).toMatchObject({ notNull: true })
    }
    expect(columns.language).toMatchObject({
      name: 'language',
      columnType: 'PgText',
    })
    expect(columns.src).toMatchObject({ name: 'src', columnType: 'PgText' })
    expect(columns.provider).toMatchObject({
      name: 'provider',
      columnType: 'PgText',
    })
  })

  test('fetchedAt is timestamptz NOT NULL with default now()', () => {
    expect(columns.fetchedAt).toMatchObject({
      name: 'fetched_at',
      columnType: 'PgTimestamp',
      notNull: true,
      hasDefault: true,
    })
  })

  test('the unique key is (token, episode_number, provider, language, src)', () => {
    const uniques = config.indexes.filter((i) => i.config.unique)
    expect(uniques).toHaveLength(1)
    expect(uniques[0]?.config.name).toBe('miruro_episode_subtitle_unique')
    expect(
      uniques[0]?.config.columns.map((c) => ('name' in c ? c.name : undefined))
    ).toEqual(['token', 'episode_number', 'provider', 'language', 'src'])
  })
})

const TOKEN = 'o8FU9Se7l1zWPEIo28kel7S1tthb6ldF'

const episodeRow = (
  overrides: Partial<MiruroEpisodeInsert> = {}
): MiruroEpisodeInsert => ({
  token: TOKEN,
  episodeNumber: 1179,
  audio: 'sub',
  provider: 'sun',
  serverName: 'icarus-2-1',
  format: 'hls',
  quality: null,
  headers: {
    Origin: 'https://ultracloud.cc',
    Referer: 'https://ultracloud.cc/',
  },
  sealedSrc: 'zTlM7GtoUrCgk4IJEESVkQ-sealed-token-sample',
  priority: 100,
  fetchedAt: new Date('2026-12-08T10:00:00Z'),
  ...overrides,
})

const subtitleRow = (
  overrides: Partial<MiruroEpisodeSubtitleInsert> = {}
): MiruroEpisodeSubtitleInsert => ({
  token: TOKEN,
  episodeNumber: 1179,
  provider: 'sun',
  language: 'en',
  src: 'https://echomeadow.glowmoon.top/a/49f17c664335f66a2b8e3a625d58955e14dd7d41b57570d3d508de0355b08c146.jpeg',
  fetchedAt: new Date('2026-12-08T10:00:00Z'),
  ...overrides,
})

describe.skipIf(!RUN)(
  'miruro_episode: round-trip and idempotent upsert (DB)',
  () => {
    test('insert + select: jsonb headers, defaults and nullables work', async () => {
      const [inserted] = await db
        .insert(miruroEpisode)
        .values(episodeRow())
        .returning()
      expect(inserted).toBeDefined()
      if (!inserted) throw new Error('expected inserted miruro_episode row')
      expect(inserted.token).toBe(TOKEN)
      expect(inserted.episodeNumber).toBe(1179)
      expect(inserted.audio).toBe('sub')
      expect(inserted.provider).toBe('sun')
      expect(inserted.serverName).toBe('icarus-2-1')
      expect(inserted.format).toBe('hls')
      expect(inserted.quality).toBeNull()
      expect(inserted.headers).toEqual({
        Origin: 'https://ultracloud.cc',
        Referer: 'https://ultracloud.cc/',
      })
      expect(inserted.priority).toBe(100)
      expect(inserted.sealedSrc).toContain('sealed-token-sample')
      expect(inserted.fetchedAt).toBeInstanceOf(Date)
    })

    test('upsert by the composite key refreshes sealedSrc/headers/fetchedAt in place', async () => {
      const first = episodeRow({
        serverName: 'vault-6-direct-2',
        sealedSrc: 'sealed-v1',
        headers: { Origin: 'https://old.example' },
        fetchedAt: new Date('2026-12-08T10:00:00Z'),
      })
      const stored1 = await upsertMiruroEpisode(db, first)
      expect(stored1.sealedSrc).toBe('sealed-v1')

      const second = episodeRow({
        serverName: 'vault-6-direct-2',
        sealedSrc: 'sealed-v2',
        headers: {
          Origin: 'https://new.example',
          Referer: 'https://r.example/',
        },
        quality: '1080p',
        fetchedAt: new Date('2026-12-08T11:00:00Z'),
      })
      const stored2 = await upsertMiruroEpisode(db, second)
      expect(stored2.sealedSrc).toBe('sealed-v2')
      expect(stored2.headers).toEqual({
        Origin: 'https://new.example',
        Referer: 'https://r.example/',
      })
      expect(stored2.quality).toBe('1080p')
      expect(stored2.fetchedAt?.getTime()).toBe(
        new Date('2026-12-08T11:00:00Z').getTime()
      )

      // No duplicate row appeared for the same key.
      const rows = await db
        .select()
        .from(miruroEpisode)
        .where(eq(miruroEpisode.serverName, 'vault-6-direct-2'))
      expect(rows).toHaveLength(1)
    })

    test('different audio/provider/server rows coexist under the same episode', async () => {
      await upsertMiruroEpisode(
        db,
        episodeRow({ serverName: 's-sub-a', audio: 'sub' })
      )
      await upsertMiruroEpisode(
        db,
        episodeRow({ serverName: 's-dub-a', audio: 'dub' })
      )
      await upsertMiruroEpisode(
        db,
        episodeRow({ provider: 'bee', serverName: 's-bee-a' })
      )
      const rows = await db
        .select()
        .from(miruroEpisode)
        .where(eq(miruroEpisode.episodeNumber, 1179))
      const keys = new Set(
        rows.map((r) => `${r.audio}/${r.provider}/${r.serverName}`)
      )
      expect(keys.has('sub/sun/s-sub-a')).toBe(true)
      expect(keys.has('dub/sun/s-dub-a')).toBe(true)
      expect(keys.has('sub/bee/s-bee-a')).toBe(true)
    })

    test('subtitle upsert is idempotent and keeps same-language distinct files', async () => {
      const en1 = subtitleRow()
      const stored1 = await upsertMiruroEpisodeSubtitle(db, en1)
      expect(stored1.language).toBe('en')

      // Same tuple again: refresh only.
      const stored2 = await upsertMiruroEpisodeSubtitle(db, {
        ...en1,
        fetchedAt: new Date('2026-12-08T12:00:00Z'),
      })
      expect(stored2.fetchedAt?.getTime()).toBe(
        new Date('2026-12-08T12:00:00Z').getTime()
      )

      // Same language, different file (sun carries two Spanish tracks in the SSR):
      // both rows survive, mirroring the anidev (episodeId, language, src) key.
      await upsertMiruroEpisodeSubtitle(
        db,
        subtitleRow({ language: 'sp', src: 'https://x.example/sp-eu.jpeg' })
      )
      await upsertMiruroEpisodeSubtitle(
        db,
        subtitleRow({ language: 'sp', src: 'https://x.example/sp-la.jpeg' })
      )
      const spRows = await db
        .select()
        .from(miruroEpisodeSubtitle)
        .where(eq(miruroEpisodeSubtitle.language, 'sp'))
      expect(spRows).toHaveLength(2)

      const enRows = await db
        .select()
        .from(miruroEpisodeSubtitle)
        .where(eq(miruroEpisodeSubtitle.language, 'en'))
      expect(enRows).toHaveLength(1)
    })
  }
)
