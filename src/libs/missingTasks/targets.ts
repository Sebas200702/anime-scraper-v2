import { EPISODE_TITLES_TARGETS } from './targets-episode-titles.js'
import { MUSIC_CONFLICT_TARGETS } from './targets-music.js'
import { PEOPLE_ABOUT_TARGETS } from './targets-people.js'
import type { MissingTarget } from './types.js'

const MAL_DETAILS_PRIORITY = 15

const malDetails = (
  description: string,
  whereSql: string | undefined
): MissingTarget => ({
  description,
  source: 'mal',
  taskType: 'anime_mal_details_hydration',
  priority: MAL_DETAILS_PRIORITY,
  fromSql: 'anime a',
  idSql: 'a.mal_id',
  whereSql,
  orderBySql: 'a.members DESC NULLS LAST, a.mal_id',
  // Misma identidad que `initializeMalDetailsTasks`.
  entityId: (id) => `mal_details_${id}`,
  payload: (id) => ({ animeId: id }),
})

/**
 * Estudio, score, rating y día de emisión (en emisión) vienen de la ficha de
 * MAL; el patch del processor solo escribe valores no nulos.
 */
export const MISSING_TARGETS: Record<string, MissingTarget> = {
  'mal-details-missing': malDetails(
    'Anime sin estudio, score o rating, o en emisión sin día de emisión',
    `NOT EXISTS (
      SELECT 1 FROM anime_producer ap
      WHERE ap.anime_id = a.mal_id AND ap.role = 'studio'
    )
    OR a.score IS NULL
    OR a.rating IS NULL
    OR (a.status = 'Currently Airing' AND a.broadcast_day IS NULL)`
  ),
  'mal-details-refresh': malDetails(
    'Todos los anime: refresca score/rating (y el resto de la ficha) desde MAL',
    undefined
  ),
  ...PEOPLE_ABOUT_TARGETS,
  ...EPISODE_TITLES_TARGETS,
  ...MUSIC_CONFLICT_TARGETS,
}

export const getMissingTarget = (name: string): MissingTarget => {
  const target = MISSING_TARGETS[name]
  if (!target) {
    throw new Error(
      `Target desconocido "${name}". Válidos: ${Object.keys(MISSING_TARGETS).join(', ')}`
    )
  }
  return target
}
