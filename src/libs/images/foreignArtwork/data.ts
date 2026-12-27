/** Read-only catalogue load, inside a `read only` transaction. */
import { sql } from 'drizzle-orm'
import type { StoredEpisode } from './episodeMatch.js'
import type { AnimeInfo } from './types.js'

export interface MediaRow {
  id: number
  source: string
  src: string
}

export interface Catalogue {
  anime: Map<number, AnimeInfo>
  /** Stored ids per anime. */
  stored: Map<number, { tvdb: number | null; tmdb: number | null }>
  /** tmdb ids the hydration tasks were queued with. */
  taskTmdb: Map<number, number[]>
  related: Map<number, number[]>
  /** Extra TMDB numbers to try for unexplained banners (audit only). */
  tracedTmdb?: Map<number, number[]>
  media: Map<number, MediaRow[]>
  /** Set by `loadCatalogue`; used by the audit's episode measure. */
  episodes?: Map<number, StoredEpisode[]>
}

const push = <T>(map: Map<number, T[]>, key: number, value: T) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

export const loadCatalogue = async (): Promise<Catalogue> => {
  const { db, closeDb } = await import('../../db.js')
  try {
    return await db.transaction(
      async (tx) => {
        const rows = async <T>(query: ReturnType<typeof sql>) =>
          (await tx.execute(query)).rows as unknown as T[]
        const catalogue: Catalogue = {
          anime: new Map(),
          stored: new Map(),
          taskTmdb: new Map(),
          related: new Map(),
          media: new Map(),
          episodes: new Map(),
        }
        for (const row of await rows<AnimeInfo>(sql`
          SELECT a.mal_id AS "malId", a.title,
            a.title_english AS "titleEnglish",
            a.title_japanese AS "titleJapanese",
            ARRAY(SELECT s.title FROM anime_title_synonym s
              WHERE s.anime_id = a.mal_id) AS synonyms,
            a.type, coalesce(a.year, extract(year FROM a.aired_from)::int) AS year,
            coalesce(a.members, 0) AS members, r.tvdb_id AS "refTvdbId"
          FROM anime a
          LEFT JOIN ingest.anime_mapping_reference r ON r.mal_id = a.mal_id`))
          catalogue.anime.set(row.malId, row)
        for (const row of await rows<{ a: number; tvdb: number; tmdb: number }>(
          sql`SELECT anime_id AS a, tvdb_id AS tvdb, tmdb_id AS tmdb
            FROM anime_external_ids
            WHERE tvdb_id IS NOT NULL OR tmdb_id IS NOT NULL`
        ))
          catalogue.stored.set(row.a, { tvdb: row.tvdb, tmdb: row.tmdb })
        for (const row of await rows<{ a: number; id: number }>(sql`
          SELECT (payload->>'animeId')::int AS a, (payload->>'tmdbId')::int AS id
          FROM ingest.task
          WHERE source = 'tmdb' AND payload ? 'tmdbId' AND payload ? 'animeId'`))
          push(catalogue.taskTmdb, row.a, row.id)
        // "Character" links crossovers, not a franchise.
        for (const row of await rows<{ a: number; b: number }>(sql`
          SELECT anime_id AS a, related_anime_id AS b FROM anime_relation
          WHERE relation_type <> 'Character'`)) {
          push(catalogue.related, row.a, row.b)
          push(catalogue.related, row.b, row.a)
        }
        for (const row of await rows<MediaRow & { a: number }>(sql`
          SELECT id, anime_id AS a, source, src FROM anime_media
          WHERE source IN ('tvdb', 'tmdb', 'anizip')`))
          push(catalogue.media, row.a, {
            id: row.id,
            source: row.source,
            src: row.src,
          })
        for (const row of await rows<StoredEpisode & { a: number }>(sql`
          SELECT e.anime_id AS a, e.number, e.title, e.aired,
            ARRAY(SELECT m.src FROM episode_media m WHERE m.episode_id = e.id
              AND m.source IN ('tvdb', 'anizip')) AS thumbs
          FROM episode e
          WHERE e.anime_id IN (SELECT anime_id FROM anime_external_ids
            WHERE tvdb_id IS NOT NULL)
            OR e.id IN (SELECT episode_id FROM episode_media
              WHERE source IN ('tvdb', 'anizip'))`))
          push(catalogue.episodes as Map<number, StoredEpisode[]>, row.a, row)
        return catalogue
      },
      { accessMode: 'read only' }
    )
  } finally {
    await closeDb()
  }
}

/** Anime reachable through relations, nearest first, bounded. */
export const relatedAnime = (
  catalogue: Catalogue,
  malId: number,
  depth = 4,
  cap = 60
): AnimeInfo[] => {
  const seen = new Set([malId])
  let frontier = [malId]
  const found: AnimeInfo[] = []
  for (let level = 0; level < depth && found.length < cap; level++) {
    const next: number[] = []
    for (const id of frontier)
      for (const other of catalogue.related.get(id) ?? []) {
        if (seen.has(other) || found.length >= cap) continue
        seen.add(other)
        next.push(other)
        const info = catalogue.anime.get(other)
        if (info) found.push(info)
      }
    frontier = next
  }
  return found
}
