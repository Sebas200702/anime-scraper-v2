import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { db } from '../src/libs/db.js'
import { candidatesSql } from '../src/libs/missingTasks/sql.js'
import {
  ANILIST_ID_CONFLICT_PREDICATE,
  ANIMETHEMES_CONFLICT_PREDICATE,
} from '../src/libs/missingTasks/targets-music.js'
import { processAnimeThemes } from '../src/processors/animeThemes.js'
import { applyAnilistLinks } from '../src/repositories/anilistIdLink.js'
import { animeThemesRepository } from '../src/repositories/animeThemes.js'
import type { ScrapingTask } from '../src/types/index.js'
import { animeThemesPayload, theme } from './fixtures/music-conflicts/themes.js'

/**
 * Integración (RUN_DB_TESTS=1): predicados del audit, sequence/slug de
 * AnimeThemes y enlaces de AniList solo-en-conflicto. Rango 9917xx.
 */
const RUN = Boolean(process.env.RUN_DB_TESTS)
const COLLIDE = 991701 // dos canciones, OP seq 1
const SPLIT = 991702 // mismo seq pero episodios distintos: no es colisión
const SAME_TITLE = 991703 // dos canciones mismo título/tipo
const CLEAN = 991704
const HYDRATE = 991705
const A = 991711
const B = 991712
const C = 991713
const ANIME = [COLLIDE, SPLIT, SAME_TITLE, CLEAN, HYDRATE, A, B, C]
const MUSIC_BASE = 991790000

const ids = (values: number[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `
  )
const scoped = (predicate: string) => ({
  description: '',
  source: 's',
  taskType: 't',
  priority: 1,
  fromSql: 'anime a',
  idSql: 'a.mal_id',
  whereSql: `a.mal_id BETWEEN 991701 AND 991719 AND (${predicate})`,
  entityId: String,
  payload: () => ({}),
})
const matched = async (predicate: string) =>
  (
    (await db.execute(candidatesSql(scoped(predicate), undefined)))
      .rows as unknown as { id: number }[]
  )
    .map((r) => Number(r.id))
    .sort()

const link = (
  animeMalId: number,
  musicId: number,
  seq: number | null,
  ep?: string
) =>
  db.execute(sql`
    INSERT INTO anime_music (anime_id, music_id, sequence, episodes)
    VALUES (${animeMalId}, ${musicId}, ${seq}, ${ep ?? null})`)
const song = (id: number, title: string, type = 'OP') =>
  db.execute(
    sql`INSERT INTO music (id, title, type) VALUES (${id}, ${title}, ${type})`
  )

const cleanup = async () => {
  await db.execute(
    sql`DELETE FROM anime_external_ids WHERE anime_id IN (${ids(ANIME)})`
  )
  await db.execute(
    sql`DELETE FROM anime_music WHERE anime_id IN (${ids(ANIME)})`
  )
  await db.execute(sql`DELETE FROM anime WHERE mal_id IN (${ids(ANIME)})`)
  await db.execute(
    sql`DELETE FROM music WHERE id BETWEEN ${MUSIC_BASE} AND ${MUSIC_BASE + 99}`
  )
}

describe.skipIf(!RUN)('music + anilist conflicts (Postgres)', () => {
  beforeAll(async () => {
    await cleanup()
    for (const id of ANIME) {
      await db.execute(
        sql`INSERT INTO anime (mal_id, title) VALUES (${id}, ${`t-${id}`})`
      )
    }
    for (let i = 1; i <= 12; i++) await song(MUSIC_BASE + i, `s${i}`)
    await db.execute(
      sql`UPDATE music SET title = 'same' WHERE id IN (${MUSIC_BASE + 5}, ${MUSIC_BASE + 6})`
    )
    await link(COLLIDE, MUSIC_BASE + 1, 1)
    await link(COLLIDE, MUSIC_BASE + 2, 1)
    await link(SPLIT, MUSIC_BASE + 3, 1, '1-6')
    await link(SPLIT, MUSIC_BASE + 4, 1, '7-12')
    await link(SAME_TITLE, MUSIC_BASE + 5, 1)
    await link(SAME_TITLE, MUSIC_BASE + 6, 2)
    await link(CLEAN, MUSIC_BASE + 7, 1)
    await link(CLEAN, MUSIC_BASE + 8, null)
    // HYDRATE: la fila de MAL/ANN ya existe sin número y con episodios.
    await song(MUSIC_BASE + 20, 'hyd1')
    await link(HYDRATE, MUSIC_BASE + 20, null, '1-12')
    await db.execute(sql`
      INSERT INTO anime_external_ids (anime_id, anilist_id, created_at, updated_at) VALUES
      (${A}, 5001, now(), now()), (${B}, 5001, now(), now()), (${C}, 5002, now(), now())`)
  })
  afterAll(cleanup)

  test('animethemes predicate = collisions ∪ same-title, not split-by-episodes/NULL', async () => {
    expect(await matched(ANIMETHEMES_CONFLICT_PREDICATE)).toEqual([
      COLLIDE,
      SAME_TITLE,
    ])
  })

  test('anilist predicate = anime in a shared anilist_id group', async () => {
    expect(await matched(ANILIST_ID_CONFLICT_PREDICATE)).toEqual([A, B])
  })

  test('hydration sets sequence from AnimeThemes, keeps episodes, stores the slug', async () => {
    const payload = animeThemesPayload(
      [
        theme(MUSIC_BASE + 20, 'OP', 1, 'hyd1'),
        theme(MUSIC_BASE + 21, 'ED', null, 'hyd2'),
      ],
      HYDRATE
    )
    const result = processAnimeThemes(
      payload as never,
      { entityId: 'hyd_show' } as ScrapingTask
    )
    await animeThemesRepository.saveAnimeThemes([result])
    const rows = (
      await db.execute(sql`
        SELECT music_id, sequence, episodes FROM anime_music
        WHERE anime_id = ${HYDRATE} ORDER BY music_id`)
    ).rows as unknown as {
      music_id: number
      sequence: number | null
      episodes: string | null
    }[]
    expect(
      rows.map((r) => [Number(r.music_id), r.sequence, r.episodes])
    ).toEqual([
      [MUSIC_BASE + 20, 1, '1-12'],
      [MUSIC_BASE + 21, 1, null],
    ])
    const slug = (
      await db.execute(
        sql`SELECT anime_themes_slug FROM anime_external_ids WHERE anime_id = ${HYDRATE}`
      )
    ).rows[0] as unknown as { anime_themes_slug: string }
    expect(slug.anime_themes_slug).toBe('hyd_show')
  })

  test('a NULL sequence from the source never erases a stored one', async () => {
    const payload = animeThemesPayload(
      [
        theme(MUSIC_BASE + 20, 'OP', null, 'hyd1'),
        theme(MUSIC_BASE + 22, 'OP', null, 'hyd3'),
      ],
      HYDRATE
    )
    await animeThemesRepository.saveAnimeThemes([
      processAnimeThemes(
        payload as never,
        { entityId: 'hyd_show' } as ScrapingTask
      ),
    ])
    const row = (
      await db.execute(
        sql`SELECT sequence FROM anime_music WHERE anime_id = ${HYDRATE} AND music_id = ${MUSIC_BASE + 20}`
      )
    ).rows[0] as unknown as { sequence: number | null }
    expect(row.sequence).toBe(1)
  })

  test('anilist links apply only to conflicts and clear the stale holder', async () => {
    // C no tiene conflicto: un enlace distinto no se reescribe.
    await applyAnilistLinks([{ animeId: C, anilistId: 7777 }])
    // A resuelve 5001: B (otro holder) se limpia.
    await applyAnilistLinks([{ animeId: A, anilistId: 5001 }])
    const rows = (
      await db.execute(
        sql`SELECT anime_id, anilist_id FROM anime_external_ids WHERE anime_id IN (${ids([A, B, C])}) ORDER BY anime_id`
      )
    ).rows as unknown as { anime_id: number; anilist_id: number | null }[]
    expect(rows.map((r) => [Number(r.anime_id), r.anilist_id])).toEqual([
      [A, 5001],
      [B, null],
      [C, 5002],
    ])
  })
})
