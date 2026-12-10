import { PLACEHOLDER_TITLE_PATTERN } from '../mal/episodeList.js'
import type { MissingTarget } from './types.js'

/** S11: real episode titles from the MAL episode list (HTML, proxies). */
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
}
