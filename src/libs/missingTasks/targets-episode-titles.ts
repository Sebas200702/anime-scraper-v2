import { PLACEHOLDER_TITLE_PATTERN } from '../mal/episodeList.js'
import type { MissingTarget } from './types.js'

/** S11: real episode titles from the MAL episode list (HTML, proxies). */
const PLACEHOLDER_EPISODE_EXISTS = `EXISTS (SELECT 1 FROM episode e WHERE e.anime_id = a.mal_id AND btrim(e.title) ~* '${PLACEHOLDER_TITLE_PATTERN}')`

/** MAL answers 404 on the episode list of these types. */
const NO_EPISODE_LIST_TYPES = `'Movie', 'OVA', 'Special', 'Music', 'PV', 'CM'`

export const EPISODE_TITLES_TARGETS: Record<string, MissingTarget> = {
  'episode-titles-mal': {
    description:
      'Anime (>= 1.000 miembros) con algún episodio vacío o de forma placeholder (lista de episodios de MAL, más populares primero)',
    source: 'malEpisodeTitles',
    taskType: 'episode_titles_hydration',
    priority: 20,
    fromSql: 'anime a',
    idSql: 'a.mal_id',
    whereSql: `a.members >= 1000 AND EXISTS (SELECT 1 FROM episode e WHERE e.anime_id = a.mal_id AND btrim(e.title) ~* '${PLACEHOLDER_TITLE_PATTERN}')`,
    orderBySql: 'a.members DESC NULLS LAST, a.mal_id',
    entityId: (id) => `episode_titles_${id}`,
    payload: (id) => ({ animeId: id }),
  },
  'episode-titles-mal-all': {
    description:
      'Anime de cualquier popularidad con algún episodio vacío o placeholder (sin Movie/OVA/Special/Music/PV/CM ni los que ya tienen tarea malEpisodeTitles completada u omitida; más populares primero)',
    source: 'malEpisodeTitles',
    taskType: 'episode_titles_hydration',
    priority: 20,
    fromSql: 'anime a',
    idSql: 'a.mal_id',
    whereSql: `(a.type IS NULL OR a.type NOT IN (${NO_EPISODE_LIST_TYPES})) AND ${PLACEHOLDER_EPISODE_EXISTS} AND NOT EXISTS (SELECT 1 FROM ingest.task t WHERE t.source = 'malEpisodeTitles' AND t.task_type = 'episode_titles_hydration' AND t.entity_id = 'episode_titles_' || a.mal_id AND t.status IN ('completed', 'skipped'))`,
    orderBySql: 'a.members DESC NULLS LAST, a.mal_id',
    entityId: (id) => `episode_titles_${id}`,
    payload: (id) => ({ animeId: id }),
  },
}
