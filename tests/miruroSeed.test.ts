import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { CONFIG } from '../src/config/config.js'
import { extractMiruroCards } from '../src/libs/miruro/miruro-cards.js'
import { MiruroParseError } from '../src/libs/miruro/miruro-error.js'
import { parseAnimeInfo } from '../src/libs/miruro/miruro-info.js'
import { upsertMiruroTitle } from '../src/libs/miruro/miruro-store.js'
import { buildMiruroTitle } from '../src/libs/miruro/miruro-title.js'
import type { MiruroTitleInsert } from '../src/libs/miruro/miruro-types.js'
import { miruroTitle } from '../src/schemas/miruro.js'

/**
 * Camino de siembra de `miruro_title` (wiring T1 + T8, S2):
 * 1. Extracción de cards desde la página de listado grabada (`/trending`).
 *    Offline: los tests de CI jamás pegan a Miruro (S8).
 * 2. Mapeo parse → fila de inserción (`buildMiruroTitle`).
 * 3. Upsert idempotente por token contra un Postgres desechable migrado
 *    desde `./drizzle` (gated con RUN_DB_TESTS=1, convención del repo).
 */

const trendingHtml = readFileSync(
  new URL('./fixtures/miruro/trending.html', import.meta.url),
  'utf-8'
)

/** Fixture de /discover: entrada uneval con cards de spotlights (camelCase). */
const discoverHtml = readFileSync(
  new URL('./fixtures/miruro/discover.html', import.meta.url),
  'utf-8'
)

/** Chunk SSR devalue tal como Miruro lo escribe en un <script> inline. */
const chunkScript = (id: number, payload: string): string =>
  `<script>__sveltekit_jjd15k.resolve(${id}, () => ${payload})</script>`

/** Bloque de hydratación SvelteKit con el payload de datos de la página. */
const hydrationPage = (dataPayload: string): string =>
  `<script>kit.start(app, element, { node_ids: [0, 2], data: [{type:"data",data:${dataPayload},uses:{}}], form: null })</script>`

describe('extractMiruroCards (fixture /trending grabada del SSR, sin red)', () => {
  test('extrae ≥20 cards completas: token + slug + romaji presentes', () => {
    const cards = extractMiruroCards(trendingHtml)
    const complete = cards.filter(
      (c) => c.slug !== null && c.titleRomaji !== null
    )
    expect(complete.length).toBeGreaterThanOrEqual(20)
  })

  test('cada slug extraído coincide con el animeschedule publicado en el SSR', () => {
    const cards = extractMiruroCards(trendingHtml)
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      if (card.slug === null) continue
      expect(trendingHtml).toContain(`animeschedule:["${card.slug}"]`)
    }
  })

  test('los tokens son únicos: sin cards duplicadas por token', () => {
    const cards = extractMiruroCards(trendingHtml)
    const tokens = cards.map((c) => c.token)
    expect(new Set(tokens).size).toBe(tokens.length)
  })

  test('las cards sin animeschedule quedan con slug null (nunca se descartan en silencio)', () => {
    const cards = extractMiruroCards(trendingHtml)
    const withoutSlug = cards.filter((c) => c.slug === null)
    expect(withoutSlug.length).toBeGreaterThan(0)
  })

  test('cards planas y anidadas ({anime:{...}}) se extraen del payload de hydratación', () => {
    const flat = hydrationPage(
      String.raw`{items:[{id:'tok-plano',external_ids:{anilist:['7'],animeschedule:['plano-slug']},title:{romaji:'Plano'}}]}`
    )
    expect(extractMiruroCards(flat)).toEqual([
      { token: 'tok-plano', slug: 'plano-slug', titleRomaji: 'Plano' },
    ])

    const nested = hydrationPage(
      String.raw`{cards:[{anime:{id:'tok-anidado',external_ids:{animeschedule:['anidado-slug']},title:{romaji:'Anidado'}}}]}`
    )
    expect(extractMiruroCards(nested)).toEqual([
      { token: 'tok-anidado', slug: 'anidado-slug', titleRomaji: 'Anidado' },
    ])
  })

  test('cards repetidas en la misma página se deduplican por token', () => {
    const repeated = hydrationPage(
      String.raw`{items:[{id:'tok-rep',external_ids:{animeschedule:['rep-slug']},title:{romaji:'Rep'}},{id:'tok-rep',external_ids:{animeschedule:['rep-slug']},title:{romaji:'Rep'}}]}`
    )
    const cards = extractMiruroCards(repeated)
    expect(cards).toHaveLength(1)
  })

  test('0 cards o hydratación ausente → MiruroParseError (nunca lista vacía en silencio)', () => {
    const empty = hydrationPage(String.raw`{items:[]}`)
    expect(() => extractMiruroCards(empty)).toThrow(MiruroParseError)
    expect(() =>
      extractMiruroCards('<html><body>sin hydratación</body></html>')
    ).toThrow(MiruroParseError)
  })
})

describe('extractMiruroCards: fixture /discover (entrada uneval, cards spotlights camelCase)', () => {
  test('extrae 12 spotlights con token + slug + romaji (formato externalIds camelCase)', () => {
    const cards = extractMiruroCards(discoverHtml)
    expect(cards).toHaveLength(12)
    const complete = cards.filter(
      (c) => c.slug !== null && c.titleRomaji !== null
    )
    expect(complete.length).toBe(12)
  })

  test('los slugs de spotlights coinciden con el animeschedule publicado en la fixture', () => {
    const cards = extractMiruroCards(discoverHtml)
    for (const card of cards) {
      expect(card.slug).not.toBeNull()
      expect(discoverHtml).toContain(`animeschedule=["${card.slug}"]`)
    }
  })

  test('tokens únicos y primera card del lens con su slug real', () => {
    const cards = extractMiruroCards(discoverHtml)
    const tokens = cards.map((c) => c.token)
    expect(new Set(tokens).size).toBe(tokens.length)
    const first = cards.find(
      (c) => c.token === 'CO_zQegvkiQ_nKO4BN3qnSTaTMQNB5nS'
    )
    expect(first?.slug).toBe('darwins-game')
  })
})

const MAP_TOKEN = 'tok-seed-mapa'
const mapHtml = chunkScript(
  2,
  String.raw`[[{anime:{id:'tok-seed-mapa',external_ids:{anilist:['42'],mal:['42'],animeschedule:['seed-mapa-slug']},title:{romaji:'Seed Mapa'},episode_counts:{raw:12,sub:12,dub:3},format:'TV'}}]]`
)

describe('mapeo del seed: parseAnimeInfo → buildMiruroTitle (sin red)', () => {
  test('la fila de inserción lleva token/slug/ids/conteos/domain/fetchedAt', () => {
    const parsed = parseAnimeInfo(mapHtml, MAP_TOKEN)
    const row: MiruroTitleInsert = buildMiruroTitle(
      parsed,
      'miruro.tv',
      new Date('2026-12-08T12:00:00Z')
    )
    expect(row.token).toBe(MAP_TOKEN)
    expect(row.slug).toBe('seed-mapa-slug')
    expect(row.anilistId).toBe(42)
    expect(row.malId).toBe(42)
    expect(row.subCount).toBe(12)
    expect(row.dubCount).toBe(3)
    expect(row.domain).toBe('miruro.tv')
    expect(row.fetchedAt).toBeInstanceOf(Date)
  })
})

const RUN = Boolean(process.env.RUN_DB_TESTS)
const DB_NAME = 'miruro_seed_test'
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
  // Los índices trgm de los sinónimos requieren la extensión, igual que en
  // los otros tests de integración.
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

describe.skipIf(!RUN)(
  'upsertMiruroTitle: DB desechable migrada desde ./drizzle',
  () => {
    test('segundo insert con el mismo token actualiza counts/domain/fetchedAt sin duplicar', async () => {
      const first: MiruroTitleInsert = {
        token: 'tok-upsert-seed',
        slug: 'spy-x-family',
        anilistId: 140960,
        malId: 140960,
        subCount: 37,
        dubCount: 24,
        domain: 'miruro.tv',
        fetchedAt: new Date('2026-12-08T10:00:00Z'),
      }
      const second: MiruroTitleInsert = {
        ...first,
        subCount: 40,
        dubCount: 0,
        domain: 'miruro.to',
        fetchedAt: new Date('2026-12-08T11:00:00Z'),
      }

      const r1 = await upsertMiruroTitle(db, first)
      expect(r1.slug).toBe('spy-x-family')
      expect(r1.subCount).toBe(37)

      const r2 = await upsertMiruroTitle(db, second)
      expect(r2.subCount).toBe(40)
      expect(r2.dubCount).toBe(0)
      expect(r2.domain).toBe('miruro.to')

      const rows = await db
        .select()
        .from(miruroTitle)
        .where(eq(miruroTitle.token, 'tok-upsert-seed'))
      expect(rows).toHaveLength(1)
      expect(rows[0]?.slug).toBe('spy-x-family')
      expect(rows[0]?.subCount).toBe(40)
      expect(rows[0]?.domain).toBe('miruro.to')
      expect(rows[0]?.fetchedAt?.getTime()).toBe(
        new Date('2026-12-08T11:00:00Z').getTime()
      )
    })
  }
)
