import type { MissingTarget } from './types.js'

/** Id de personaje de MAL: los ≥ 1e9 son solo-AniList y no existen en MAL. */
const ANILIST_ONLY_CHARACTER_FLOOR = 1_000_000_000

/**
 * Relevancia: el staff/personaje con el anime más popular (más `members`)
 * primero.
 */
const mostPopularAnime = (link: string, idColumn: string, alias: string) =>
  `(SELECT max(an.members) FROM ${link} x JOIN anime an ON an.mal_id = x.anime_id WHERE x.${idColumn} = ${alias}.mal_id) DESC NULLS LAST, ${alias}.mal_id`

/**
 * S4/S5: biografía (`about`) del staff y de los personajes desde MAL HTML
 * (proxies). Jikan no se usa (L3). AniList queda fuera, ver `docs/BACKFILL.md`.
 */
export const PEOPLE_ABOUT_TARGETS: Record<string, MissingTarget> = {
  'staff-about-missing': {
    description: 'Staff sin about (ficha HTML de MAL, más relevantes primero)',
    // Misma identidad que `initializeMalPeopleTasks`: la ficha de persona
    // también trae el retrato y ahora la biografía.
    source: 'malPeople',
    taskType: 'staff_image_hydration',
    priority: 20,
    fromSql: 'staff s',
    idSql: 's.mal_id',
    whereSql: "s.about IS NULL OR s.about = ''",
    orderBySql: mostPopularAnime('anime_staff', 'staff_id', 's'),
    entityId: (id) => `staff_image_${id}`,
    payload: (id) => ({ staffId: id }),
  },
  'character-about-missing': {
    description:
      'Personajes de MAL sin about (ficha HTML de MAL, más relevantes primero)',
    source: 'malCharacterPage',
    taskType: 'character_about_hydration',
    priority: 20,
    fromSql: 'character c',
    idSql: 'c.mal_id',
    whereSql: `(c.about IS NULL OR c.about = '') AND c.mal_id < ${ANILIST_ONLY_CHARACTER_FLOOR}`,
    orderBySql: mostPopularAnime('anime_character', 'character_id', 'c'),
    entityId: (id) => `character_about_${id}`,
    payload: (id) => ({ characterId: id }),
  },
  'character-about-mal-api': {
    description:
      'Anime (>= 10.000 miembros) con personajes sin about: biografías de todo el reparto en un request de la API de MAL',
    source: 'malCharacterBios',
    taskType: 'anime_character_bios_hydration',
    priority: 20,
    fromSql: 'anime a',
    idSql: 'a.mal_id',
    whereSql: `a.members >= 10000 AND EXISTS (SELECT 1 FROM anime_character ac JOIN character c ON c.mal_id = ac.character_id WHERE ac.anime_id = a.mal_id AND (c.about IS NULL OR c.about = '') AND c.mal_id < ${ANILIST_ONLY_CHARACTER_FLOOR})`,
    orderBySql: 'a.members DESC NULLS LAST, a.mal_id',
    entityId: (id) => `character_bios_${id}`,
    payload: (id) => ({ animeId: id }),
  },
}
