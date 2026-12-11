import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { CONFIG } from '../src/config/config.js'
import {
  mapMiruroEpisodeToSource,
  mapMiruroSubtitleToEpisodeSubtitle,
  promoteMiruroToCatalog,
  resolveTitleAnimeId,
  selectBestSourcesPerProviderAudio,
} from '../src/libs/miruro/miruro-promote.js'
import type {
  MiruroEpisodeRow,
  MiruroEpisodeSubtitleRow,
} from '../src/libs/miruro/miruro-types.js'
import { anime } from '../src/schemas/anime.js'
import { animeExternalIds } from '../src/schemas/animeExternal.js'
import {
  episode,
  episodeSource,
  episodeSubtitle,
} from '../src/schemas/episode.js'
import {
  miruroEpisode,
  miruroEpisodeSubtitle,
  miruroTitle,
} from '../src/schemas/miruro.js'
import { parsePromoteArgs } from '../src/scripts/miruroPromote.js'

const RUN = Boolean(process.env.RUN_DB_TESTS)
const DB_NAME = 'miruro_promote_test'
const BASE = CONFIG.DATABASE_URL
const adminUrl = BASE.replace(/\/[^/]+$/, '/postgres')
const testUrl = BASE.replace(/\/[^/]+$/, `/${DB_NAME}`)

const TOKEN = 'o8FU9Se7l1zWPEIo28kel7S1tthb6ldF'
const SEALED_SAMPLE = 'zTlM7GtoUrCgk4IJEESVkQ-opaque-sealed-stream'

const makeEpisodeRow = (
  overrides: Partial<MiruroEpisodeRow> = {}
): MiruroEpisodeRow => ({
  id: 1,
  token: TOKEN,
  episodeNumber: 1,
  audio: 'sub',
  provider: 'sun',
  serverName: 'icarus-1',
  format: 'hls',
  quality: '1080p',
  headers: { Referer: 'https://strm.cx/' },
  sealedSrc: SEALED_SAMPLE,
  priority: 100,
  fetchedAt: new Date('2026-12-08T10:00:00Z'),
  ...overrides,
})

const makeSubtitleRow = (
  overrides: Partial<MiruroEpisodeSubtitleRow> = {}
): MiruroEpisodeSubtitleRow => ({
  id: 1,
  token: TOKEN,
  episodeNumber: 1,
  provider: 'sun',
  language: 'en',
  src: 'https://cdn.example/sub-en.jpeg',
  fetchedAt: new Date('2026-12-08T10:00:00Z'),
  ...overrides,
})

describe('selectBestSourcesPerProviderAudio', () => {
  test('returns empty array for empty input', () => {
    expect(selectBestSourcesPerProviderAudio([])).toEqual([])
  })

  test('picks lowest priority ASC within the same (episodeNumber, provider, audio)', () => {
    const rows = [
      makeEpisodeRow({ id: 1, serverName: 's-low', priority: 200 }),
      makeEpisodeRow({ id: 2, serverName: 's-best', priority: 50 }),
      makeEpisodeRow({ id: 3, serverName: 's-mid', priority: 100 }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(2)
    expect(winners[0]?.serverName).toBe('s-best')
  })

  test('prefers non-null serverName when priority is tied', () => {
    const rows = [
      makeEpisodeRow({
        id: 1,
        serverName: null,
        priority: 100,
        fetchedAt: new Date('2026-12-08T12:00:00Z'),
      }),
      makeEpisodeRow({
        id: 2,
        serverName: 'vault-1',
        priority: 100,
        fetchedAt: new Date('2026-12-08T09:00:00Z'),
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(2)
    expect(winners[0]?.serverName).toBe('vault-1')
  })

  test('picks newest fetchedAt DESC when priority and serverName nullness tie', () => {
    const rows = [
      makeEpisodeRow({
        id: 1,
        serverName: 'srv-old',
        priority: 100,
        fetchedAt: new Date('2026-12-08T08:00:00Z'),
      }),
      makeEpisodeRow({
        id: 2,
        serverName: 'srv-new',
        priority: 100,
        fetchedAt: new Date('2026-12-08T12:00:00Z'),
      }),
      makeEpisodeRow({
        id: 3,
        serverName: 'srv-mid',
        priority: 100,
        fetchedAt: new Date('2026-12-08T10:00:00Z'),
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(2)
    expect(winners[0]?.serverName).toBe('srv-new')
  })

  test('picks lowest id ASC when priority, serverName nullness, and fetchedAt all tie', () => {
    const sameTime = new Date('2026-12-08T10:00:00Z')
    const rows = [
      makeEpisodeRow({
        id: 15,
        serverName: 'srv-b',
        priority: 100,
        fetchedAt: sameTime,
      }),
      makeEpisodeRow({
        id: 4,
        serverName: 'srv-a',
        priority: 100,
        fetchedAt: sameTime,
      }),
      makeEpisodeRow({
        id: 9,
        serverName: 'srv-c',
        priority: 100,
        fetchedAt: sameTime,
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(1)
    expect(winners[0]?.id).toBe(4)
  })

  test('keeps distinct (episodeNumber, provider, audio) groups separate and deterministic', () => {
    const rows = [
      makeEpisodeRow({
        id: 1,
        episodeNumber: 2,
        provider: 'sun',
        audio: 'sub',
      }),
      makeEpisodeRow({
        id: 2,
        episodeNumber: 1,
        provider: 'sun',
        audio: 'dub',
      }),
      makeEpisodeRow({
        id: 3,
        episodeNumber: 1,
        provider: 'bee',
        audio: 'sub',
      }),
      makeEpisodeRow({
        id: 4,
        episodeNumber: 1,
        provider: 'sun',
        audio: 'sub',
        priority: 50,
      }),
      makeEpisodeRow({
        id: 5,
        episodeNumber: 1,
        provider: 'sun',
        audio: 'sub',
        priority: 100,
      }),
    ]
    const winners = selectBestSourcesPerProviderAudio(rows)
    expect(winners).toHaveLength(4)
    expect(
      winners.map((w) => `${w.episodeNumber}:${w.provider}:${w.audio}:${w.id}`)
    ).toEqual(['1:bee:sub:3', '1:sun:dub:2', '1:sun:sub:4', '2:sun:sub:1'])
  })
})

describe('row mapping', () => {
  test('mapMiruroEpisodeToSource preserves sealedSrc verbatim and headers', () => {
    const row = makeEpisodeRow({
      sealedSrc: SEALED_SAMPLE,
      provider: 'sun',
      serverName: 'icarus-2-1',
      format: 'hls',
      quality: '1080p',
      audio: 'sub',
      headers: {
        Origin: 'https://ultracloud.cc',
        Referer: 'https://ultracloud.cc/',
      },
      priority: 42,
    })
    const mapped = mapMiruroEpisodeToSource(row, 999)
    expect(mapped).toEqual({
      episodeId: 999,
      src: SEALED_SAMPLE,
      provider: 'sun',
      serverName: 'icarus-2-1',
      format: 'hls',
      quality: '1080p',
      audio: 'sub',
      headers: {
        Origin: 'https://ultracloud.cc',
        Referer: 'https://ultracloud.cc/',
      },
      priority: 42,
      audioLanguage: 'ja',
      hardsubLanguage: null,
    })
  })

  test('mapMiruroEpisodeToSource preserves null quality, serverName, and headers', () => {
    const row = makeEpisodeRow({
      serverName: null,
      quality: null,
      headers: null,
    })
    const mapped = mapMiruroEpisodeToSource(row, 7)
    expect(mapped.serverName).toBeNull()
    expect(mapped.quality).toBeNull()
    expect(mapped.headers).toBeNull()
    expect(mapped.src).toBe(SEALED_SAMPLE)
  })

  test('mapMiruroSubtitleToEpisodeSubtitle maps language and src verbatim', () => {
    const sub = makeSubtitleRow({
      language: 'es',
      src: 'https://cdn.example/track-es.jpeg',
    })
    expect(mapMiruroSubtitleToEpisodeSubtitle(sub, 77)).toEqual({
      episodeId: 77,
      language: 'es',
      src: 'https://cdn.example/track-es.jpeg',
    })
  })

  test('mapMiruroSubtitleToEpisodeSubtitle canonicalizes the staged code with the shared util', () => {
    expect(
      mapMiruroSubtitleToEpisodeSubtitle(
        makeSubtitleRow({ language: 'ge', src: 'https://cdn.example/de.vtt' }),
        77
      )
    ).toEqual({
      episodeId: 77,
      language: 'de',
      src: 'https://cdn.example/de.vtt',
    })
    expect(
      mapMiruroSubtitleToEpisodeSubtitle(
        makeSubtitleRow({ language: 'sp', src: 'https://cdn.example/sp.vtt' }),
        77
      )?.language
    ).toBe('es')
  })

  test('mapMiruroSubtitleToEpisodeSubtitle returns null for unknown codes', () => {
    expect(
      mapMiruroSubtitleToEpisodeSubtitle(
        makeSubtitleRow({ language: 'xx', src: 'https://cdn.example/x.vtt' }),
        77
      )
    ).toBeNull()
  })

  test('knob sorts after every other Miruro provider', async () => {
    const { MIRURO_PROVIDER_PRIORITY } = await import(
      '../src/libs/miruro/miruro-promote.js'
    )
    const { knob, ...others } = MIRURO_PROVIDER_PRIORITY
    for (const priority of Object.values(others)) {
      expect(knob).toBeGreaterThan(priority ?? 0)
    }
  })
})

describe('resolveTitleAnimeId', () => {
  test('prefers anilist_id match over mal_id fallback', () => {
    const result = resolveTitleAnimeId(
      { anilistId: 21, malId: 999 },
      new Map([[21, 21]]),
      new Set([999])
    )
    expect(result).toEqual({ animeId: 21, matchedBy: 'anilist_id' })
  })

  test('falls back to mal_id when anilist_id has no match and mal_id is non-null', () => {
    const result = resolveTitleAnimeId(
      { anilistId: 55555, malId: 11061 },
      new Map(),
      new Set([11061])
    )
    expect(result).toEqual({ animeId: 11061, matchedBy: 'mal_id' })
  })

  test('returns null when neither anilist_id nor mal_id matches', () => {
    const result = resolveTitleAnimeId(
      { anilistId: 55555, malId: 99999 },
      new Map(),
      new Set([21])
    )
    expect(result).toBeNull()
  })

  test('returns null when anilist_id has no match and mal_id is null', () => {
    const result = resolveTitleAnimeId(
      { anilistId: 55555, malId: null },
      new Map(),
      new Set([21])
    )
    expect(result).toBeNull()
  })
})

describe('parsePromoteArgs', () => {
  test('returns clean defaults when no flags are passed', () => {
    expect(parsePromoteArgs([])).toEqual({
      dry: false,
      createMissingEpisodes: false,
      limit: undefined,
      token: undefined,
      anilistId: undefined,
    })
  })

  test('parses all supported flags', () => {
    expect(
      parsePromoteArgs([
        '--dry',
        '--limit',
        '25',
        '--token',
        TOKEN,
        '--anilist-id',
        '21',
        '--create-missing-episodes',
      ])
    ).toEqual({
      dry: true,
      createMissingEpisodes: true,
      limit: 25,
      token: TOKEN,
      anilistId: 21,
    })
  })

  test('rejects invalid --limit and --anilist-id values', () => {
    expect(() => parsePromoteArgs(['--limit', '0'])).toThrow(/--limit/)
    expect(() => parsePromoteArgs(['--limit', 'abc'])).toThrow(/--limit/)
    expect(() => parsePromoteArgs(['--anilist-id', '-5'])).toThrow(
      /--anilist-id/
    )
    expect(() => parsePromoteArgs(['--token'])).toThrow(/--token/)
  })
})

let pool: Pool
let db: ReturnType<typeof drizzle>

beforeAll(async () => {
  if (!RUN) return

  const admin = new Pool({ connectionString: adminUrl })
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${DB_NAME}`)
  await admin.end()

  pool = new Pool({ connectionString: testUrl })
  await pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm')
  await migrate(drizzle(pool), { migrationsFolder: './drizzle' })

  // Ensure episode_source reflects the mirrored T7 schema even before the
  // local scraper migration for T7 is generated.
  await pool.query(`
    ALTER TABLE episode_source
      ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'miruro',
      ADD COLUMN IF NOT EXISTS server_name text,
      ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'hls',
      ADD COLUMN IF NOT EXISTS quality text,
      ADD COLUMN IF NOT EXISTS audio text NOT NULL DEFAULT 'sub',
      ADD COLUMN IF NOT EXISTS headers jsonb,
      ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 100;
    DROP INDEX IF EXISTS episode_source_unique;
    CREATE UNIQUE INDEX IF NOT EXISTS episode_source_episode_provider_audio_unique
      ON episode_source (episode_id, provider, audio);
  `)

  db = drizzle(pool)
})

afterAll(async () => {
  if (!RUN) return
  await pool.end()
  const admin = new Pool({ connectionString: adminUrl })
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`)
  await admin.end()
})

describe.skipIf(!RUN)('promoteMiruroToCatalog (DB integration)', () => {
  test('promotes matched titles, collapses duplicate servers, skips missing episodes by default, and refreshes idempotently', async () => {
    // Seed catalog anime + external IDs + one existing episode.
    await db.insert(anime).values([
      { malId: 21, title: 'One Piece' },
      { malId: 11061, title: 'Hunter x Hunter (2011)' },
    ])
    await db.insert(animeExternalIds).values([{ animeId: 21, anilistId: 21 }])

    const [opEp1] = await db
      .insert(episode)
      .values({ animeId: 21, number: 1, title: 'I am Luffy!' })
      .returning()
    expect(opEp1).toBeDefined()
    if (!opEp1) throw new Error('expected inserted episode row')

    // Seed miruro_title:
    // 1. One Piece (matched via anime_external_ids.anilist_id)
    // 2. HxH (matched via fallback anime.mal_id because no anime_external_ids row)
    // 3. Unknown title (unresolved -> missingAnime)
    await db.insert(miruroTitle).values([
      {
        token: 'tok-op',
        slug: 'one-piece',
        anilistId: 21,
        malId: 21,
        subCount: 2,
        dubCount: 1,
        domain: 'miruro.tv',
      },
      {
        token: 'tok-hxh',
        slug: 'hunter-x-hunter',
        anilistId: 11061,
        malId: 11061,
        subCount: 1,
        dubCount: 0,
        domain: 'miruro.tv',
      },
      {
        token: 'tok-unknown',
        slug: 'unknown-show',
        anilistId: 999999,
        malId: null,
        subCount: 1,
        dubCount: 0,
        domain: 'miruro.tv',
      },
    ])

    // Seed miruro_episode:
    // - One Piece ep 1: two servers for (sun, sub) -> should collapse to priority 50
    // - One Piece ep 2: missing episode in catalog
    // - HxH ep 1: missing episode in catalog
    await db.insert(miruroEpisode).values([
      {
        token: 'tok-op',
        episodeNumber: 1,
        audio: 'sub',
        provider: 'sun',
        serverName: 'srv-slow',
        format: 'hls',
        quality: '720p',
        headers: { Referer: 'https://strm.cx/' },
        sealedSrc: 'sealed-op-ep1-slow',
        priority: 100,
      },
      {
        token: 'tok-op',
        episodeNumber: 1,
        audio: 'sub',
        provider: 'sun',
        serverName: 'srv-fast',
        format: 'hls',
        quality: '1080p',
        headers: { Referer: 'https://strm.cx/' },
        sealedSrc: 'sealed-op-ep1-fast',
        priority: 50,
      },
      {
        token: 'tok-op',
        episodeNumber: 2,
        audio: 'sub',
        provider: 'sun',
        serverName: 'srv-ep2',
        format: 'hls',
        quality: '1080p',
        headers: null,
        sealedSrc: 'sealed-op-ep2',
        priority: 50,
      },
      {
        token: 'tok-hxh',
        episodeNumber: 1,
        audio: 'sub',
        provider: 'bee',
        serverName: 'srv-hxh-1',
        format: 'hls',
        quality: '1080p',
        headers: null,
        sealedSrc: 'sealed-hxh-ep1',
        priority: 50,
      },
    ])

    // Seed subtitles (including duplicate URL across providers for op ep 1)
    await db.insert(miruroEpisodeSubtitle).values([
      {
        token: 'tok-op',
        episodeNumber: 1,
        provider: 'sun',
        language: 'en',
        src: 'https://cdn.example/op-1-en.jpeg',
      },
      {
        token: 'tok-op',
        episodeNumber: 1,
        provider: 'bee',
        language: 'en',
        src: 'https://cdn.example/op-1-en.jpeg',
      },
      {
        token: 'tok-op',
        episodeNumber: 1,
        provider: 'sun',
        language: 'es',
        src: 'https://cdn.example/op-1-es.jpeg',
      },
    ])

    // 1. Dry run writes nothing
    const dryReport = await promoteMiruroToCatalog(db, { dry: true })
    expect(dryReport.dry).toBe(true)
    expect(dryReport.matchedTitles).toBe(2)
    expect(dryReport.matchedByAnilistId).toBe(1)
    expect(dryReport.matchedByMalId).toBe(1)
    expect(dryReport.missingAnime).toHaveLength(1)
    expect(dryReport.missingAnime[0]?.token).toBe('tok-unknown')
    expect(dryReport.missingEpisodes).toHaveLength(2)
    expect(dryReport.promotedSources).toBe(1)
    expect(dryReport.collapsedDuplicateServers).toBe(1)
    expect(dryReport.promotedSubtitles).toBe(2)

    const sourcesAfterDry = await db.select().from(episodeSource)
    expect(sourcesAfterDry).toHaveLength(0)

    // 2. Real promotion (default createMissingEpisodes = false)
    const report1 = await promoteMiruroToCatalog(db)
    expect(report1.dry).toBe(false)
    expect(report1.promotedSources).toBe(1)
    expect(report1.collapsedDuplicateServers).toBe(1)
    expect(report1.promotedSubtitles).toBe(2)
    expect(report1.missingEpisodes).toHaveLength(2)
    expect(report1.createdEpisodes).toBe(0)

    const storedSources1 = await db
      .select()
      .from(episodeSource)
      .where(eq(episodeSource.episodeId, opEp1.id))
    expect(storedSources1).toHaveLength(1)
    expect(storedSources1[0]?.src).toBe('sealed-op-ep1-fast')
    expect(storedSources1[0]?.serverName).toBe('srv-fast')
    expect(storedSources1[0]?.priority).toBe(50)

    const storedSubs1 = await db
      .select()
      .from(episodeSubtitle)
      .where(eq(episodeSubtitle.episodeId, opEp1.id))
    expect(storedSubs1).toHaveLength(2)

    // 3. Re-run after refreshing miruro_episode updates episode_source in place
    await db
      .update(miruroEpisode)
      .set({ sealedSrc: 'sealed-op-ep1-fast-v2', quality: '4k' })
      .where(eq(miruroEpisode.serverName, 'srv-fast'))

    const report2 = await promoteMiruroToCatalog(db)
    expect(report2.promotedSources).toBe(1)

    const storedSources2 = await db
      .select()
      .from(episodeSource)
      .where(eq(episodeSource.episodeId, opEp1.id))
    expect(storedSources2).toHaveLength(1)
    expect(storedSources2[0]?.src).toBe('sealed-op-ep1-fast-v2')
    expect(storedSources2[0]?.quality).toBe('4k')

    // 4. Promotion with createMissingEpisodes: true creates missing episodes & promotes them
    const report3 = await promoteMiruroToCatalog(db, {
      createMissingEpisodes: true,
    })
    expect(report3.createdEpisodes).toBe(2)
    expect(report3.missingEpisodes).toHaveLength(0)
    expect(report3.promotedSources).toBe(3)

    const allEpisodes = await db.select().from(episode)
    expect(allEpisodes).toHaveLength(3)
    expect(
      allEpisodes.find((e) => e.animeId === 21 && e.number === 2)?.title
    ).toBe('Episode 2')
    expect(
      allEpisodes.find((e) => e.animeId === 11061 && e.number === 1)?.title
    ).toBe('Episode 1')
  })
})
