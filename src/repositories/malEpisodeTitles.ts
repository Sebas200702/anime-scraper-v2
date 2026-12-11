import { type SQL, sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import { PLACEHOLDER_TITLE_PATTERN } from '../libs/mal/episodeList.js'
import type { MalEpisodeTitlesResult } from '../processors/malEpisodeTitles.js'
import { chunk } from '../utils/chunk.js'

export interface EpisodeTitleFill {
  animeId: number
  number: number
  title: string | null
  aired: string | null
}

/**
 * Fill-only UPDATE of existing `episode` rows (never INSERT): the title is
 * replaced only when the stored one is empty or placeholder-shaped, `aired`
 * only when NULL. A row with a real title and a date is not even touched.
 */
export const buildFillEpisodeTitlesSql = (rows: EpisodeTitleFill[]): SQL => sql`
  UPDATE episode e
  SET title = CASE WHEN btrim(e.title) ~* ${PLACEHOLDER_TITLE_PATTERN}
                   THEN COALESCE(v.title, e.title) ELSE e.title END,
      aired = COALESCE(e.aired, v.aired)
  FROM (VALUES ${sql.join(
    rows.map(
      (r) =>
        sql`(${r.animeId}::int, ${r.number}::int, ${r.title}::text, ${r.aired}::text)`
    ),
    sql`, `
  )}) AS v(anime_id, number, title, aired)
  WHERE e.anime_id = v.anime_id AND e.number = v.number
    AND ((v.title IS NOT NULL AND btrim(e.title) ~* ${PLACEHOLDER_TITLE_PATTERN})
      OR (v.aired IS NOT NULL AND e.aired IS NULL))
`

/** Writes MAL episode titles/dates without ever overwriting a real title. */
export const malEpisodeTitlesRepository = {
  async saveMalEpisodeTitles(
    results: MalEpisodeTitlesResult[]
  ): Promise<number> {
    const rows = results.flatMap((r) =>
      r.episodes.map((e) => ({ animeId: r.animeId, ...e }))
    )
    for (const batch of chunk(rows, 500)) {
      await db.execute(buildFillEpisodeTitlesSql(batch))
    }
    return results.length
  },
}
