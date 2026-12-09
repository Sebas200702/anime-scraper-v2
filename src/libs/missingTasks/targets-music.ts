import { sql } from 'drizzle-orm'
import { animeThemesRepository } from '../../repositories/animeThemes.js'
import {
  animeThemesGate,
  fetchSlugList,
  fetchSlugPage,
  resolveSlugsByMalId,
} from '../../services/animeThemesSlug.js'
import { db } from '../db.js'
import type { MissingTarget } from './types.js'

/**
 * Presets de la limpieza de música y de `anilist_id` (S8). Los predicados son
 * los de anidev `scripts/db/audit/audit.sql` (`anime_music_sequence_collisions`,
 * `music_same_title_type_in_anime`, `anilist_id_dupe_groups`).
 */

/** Colisiones (anime, tipo, sequence) que no se explican por episodios distintos. */
const SEQUENCE_COLLISION_ANIME = `
  SELECT am.anime_id FROM anime_music am JOIN music m ON m.id = am.music_id
  WHERE am.sequence IS NOT NULL
  GROUP BY am.anime_id, m.type, am.sequence
  HAVING count(*) > 1
    AND NOT (count(DISTINCT nullif(trim(am.episodes), '')) = count(*)
             AND count(*) FILTER (WHERE nullif(trim(am.episodes), '') IS NULL) = 0)`

/** Mismo título y tipo con >1 canción dentro de un anime. */
const SAME_TITLE_ANIME = `
  SELECT am.anime_id FROM anime_music am JOIN music m ON m.id = am.music_id
  GROUP BY am.anime_id, lower(trim(m.title)), m.type
  HAVING count(DISTINCT m.id) > 1`

export const ANIMETHEMES_CONFLICT_PREDICATE = `a.mal_id IN (${SEQUENCE_COLLISION_ANIME}
  UNION ${SAME_TITLE_ANIME})`

/** Anime con un `anilist_id` compartido con otra fila. */
export const ANILIST_ID_CONFLICT_PREDICATE = `a.mal_id IN (
  SELECT anime_id FROM anime_external_ids
  WHERE anilist_id IN (
    SELECT anilist_id FROM anime_external_ids
    WHERE anilist_id IS NOT NULL GROUP BY anilist_id HAVING count(*) > 1))`

/**
 * La identidad de la tarea de AnimeThemes es el **slug**, no el id de MAL, y
 * `entityId` es síncrono: `prepare()` carga antes el mapa id → slug desde
 * `anime_external_ids.anime_themes_slug`.
 */
let slugByAnimeId: ReadonlyMap<number, string> = new Map()

export const primeAnimeThemesSlugs = (slugs: ReadonlyMap<number, string>) => {
  slugByAnimeId = slugs
}

const loadAnimeThemesSlugs = async () => {
  const { rows } = await db.execute(sql`
    SELECT anime_id, anime_themes_slug FROM anime_external_ids
    WHERE anime_themes_slug IS NOT NULL
  `)
  primeAnimeThemesSlugs(
    new Map(
      (
        rows as unknown as { anime_id: number; anime_themes_slug: string }[]
      ).map((r) => [Number(r.anime_id), r.anime_themes_slug])
    )
  )
}

const NO_SLUG_FROM = `anime a LEFT JOIN anime_external_ids x ON x.anime_id = a.mal_id
  WHERE x.anime_themes_slug IS NULL AND ${ANIMETHEMES_CONFLICT_PREDICATE}`

const countWithoutSlug = async (): Promise<number> => {
  const { rows } = await db.execute(
    sql.raw(`SELECT count(*)::int AS n FROM ${NO_SLUG_FROM}`)
  )
  return Number((rows[0] as unknown as { n: number }).n)
}

/**
 * Resuelve el slug de los anime del predicado que no lo tienen (título →
 * candidatos → ficha que confirma el id de MAL), lo guarda con la misma
 * escritura que la hidratación y carga el mapa. Lo no resoluble queda en null.
 */
const resolveMissingSlugs = async () => {
  const { rows } = await db.execute(
    sql.raw(
      `SELECT a.mal_id, a.title, a.title_english FROM ${NO_SLUG_FROM} ORDER BY a.mal_id`
    )
  )
  const animes = (
    rows as unknown as {
      mal_id: number
      title: string | null
      title_english: string | null
    }[]
  ).map((r) => ({
    malId: Number(r.mal_id),
    titles: [r.title, r.title_english],
  }))
  if (animes.length > 0) {
    try {
      const { slugs, unresolved } = await resolveSlugsByMalId({
        animes,
        list: await fetchSlugList(),
        fetchPage: fetchSlugPage,
        gate: animeThemesGate(),
      })
      await animeThemesRepository.saveSlugs([...slugs])
      console.log(
        `animethemes slugs: resolved=${slugs.size} unresolved=${unresolved.length}`
      )
    } catch (error) {
      console.warn(
        `animethemes slugs: lista no disponible (${error instanceof Error ? error.message : error}); ${animes.length} sin resolver`
      )
    }
  }
  await loadAnimeThemesSlugs()
}

const slugOf = (animeId: number): string => {
  const slug = slugByAnimeId.get(animeId)
  if (!slug) throw new Error(`Sin slug de AnimeThemes para el anime ${animeId}`)
  return slug
}

export type PreparedTarget = MissingTarget & { prepare: () => Promise<void> }

export const MUSIC_CONFLICT_TARGETS: Record<string, PreparedTarget> = {
  'animethemes-music-conflicts': {
    description:
      'Anime con colisiones de sequence o canciones de mismo título/tipo: re-hidrata OP/ED desde AnimeThemes (solo los de slug conocido)',
    source: 'animeThemes',
    taskType: 'anime_themes_hydration',
    priority: 10,
    fromSql: 'anime a JOIN anime_external_ids x ON x.anime_id = a.mal_id',
    idSql: 'a.mal_id',
    whereSql: `x.anime_themes_slug IS NOT NULL AND ${ANIMETHEMES_CONFLICT_PREDICATE}`,
    orderBySql: 'a.mal_id',
    // Misma identidad que `initializeAnimeThemesTasks`.
    entityId: slugOf,
    payload: (id) => ({ slug: slugOf(id) }),
    prepare: resolveMissingSlugs,
    countUnresolved: countWithoutSlug,
  },
  'anilist-id-conflicts': {
    description:
      'Anime que comparten anilist_id: re-resuelve el id en AniList por idMal (null si es ambiguo)',
    source: 'anilist',
    taskType: 'anime_banner_hydration',
    priority: 15,
    fromSql: 'anime a',
    idSql: 'a.mal_id',
    whereSql: ANILIST_ID_CONFLICT_PREDICATE,
    orderBySql: 'a.mal_id',
    // Misma identidad que `initializeAnilistTasks` (banner por anime).
    entityId: (id) => `anime_banner_${id}`,
    payload: (id) => ({ animeId: id }),
    prepare: async () => {},
  },
}
