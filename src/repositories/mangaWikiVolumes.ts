import { inArray, sql } from 'drizzle-orm'
import type { db as Database } from '../libs/db.js'
import { INFERRED_VOLUME } from '../libs/manga-metadata/index.js'
import {
  type KnownWork,
  WIKIPEDIA,
  type WikiVolumesStore,
} from '../libs/manga-wiki-volumes/index.js'
import { manga } from '../schemas/manga.js'
import { mangaChapterInfo } from '../schemas/mangaMetadata.js'
import { findVolumeChanges, saveVolumeChanges } from './mangaVolumes.js'

/** Comics with a chapter that has no volume, or without chapters at all. */
export const findWorksLackingVolumes = async (
  db: typeof Database
): Promise<number[]> => {
  const { rows } = await db.execute<{ id: number }>(sql`
    SELECT m.mal_id AS id FROM manga m
    WHERE m.type IN ('manga', 'manhwa', 'manhua')
      AND (
        NOT EXISTS (SELECT 1 FROM manga_chapter_info c WHERE c.manga_id = m.mal_id)
        OR EXISTS (
          SELECT 1 FROM manga_chapter_info c
          WHERE c.manga_id = m.mal_id
            AND (c.volume IS NULL OR ${INFERRED_VOLUME} = ANY(c.sources))
        )
      )
    ORDER BY m.members DESC NULLS LAST
  `)
  return rows.map(({ id }) => id)
}

export const createWikiVolumesStore = (
  db: typeof Database
): WikiVolumesStore => ({
  async load(ids) {
    if (ids.length === 0) return new Map()
    const works = await db
      .select({
        id: manga.malId,
        status: manga.status,
        volumes: manga.volumes,
        chapters: manga.chapters,
      })
      .from(manga)
      .where(inArray(manga.malId, [...ids]))
    const stored = await db
      .select({
        mangaId: mangaChapterInfo.mangaId,
        number: mangaChapterInfo.number,
        volume: mangaChapterInfo.volume,
        sources: mangaChapterInfo.sources,
      })
      .from(mangaChapterInfo)
      .where(inArray(mangaChapterInfo.mangaId, [...ids]))
    const reported = new Map<number, Map<number, number>>()
    const latest = new Map<number, number>()
    for (const { mangaId, number, volume, sources } of stored) {
      if (!sources.every((source) => source === WIKIPEDIA))
        latest.set(mangaId, Math.max(latest.get(mangaId) ?? 0, Number(number)))
      const isOwn =
        sources.includes(INFERRED_VOLUME) || sources.includes(WIKIPEDIA)
      if (volume === null || isOwn || !Number.isInteger(Number(number)))
        continue
      const work = reported.get(mangaId) ?? new Map<number, number>()
      reported.set(mangaId, work.set(Number(number), Number(volume)))
    }
    return new Map(
      works.map(({ id, status, volumes, chapters }) => {
        const isFinished = status === 'finished'
        const known: Omit<KnownWork, 'isShared'> = {
          reported: reported.get(id) ?? new Map(),
          volumes: isFinished && volumes ? volumes : null,
          chapters: isFinished && chapters ? chapters : null,
          latest: isFinished ? null : (latest.get(id) ?? null),
        }
        return [id, known]
      })
    )
  },

  /** Adds the chapters no other source has, and settles the rest. */
  async save(mangaId, volumes) {
    const rows = JSON.stringify(
      [...volumes].map(([number, volume]) => ({ number, volume }))
    )
    return db.transaction(async (tx) => {
      const written = await tx.execute(sql`
        INSERT INTO manga_chapter_info AS t (manga_id, number, volume, sources)
        SELECT ${mangaId}::int, s.number, s.volume, array[${WIKIPEDIA}]::text[]
        FROM jsonb_to_recordset(${rows}::jsonb) AS s(number numeric, volume numeric)
        ON CONFLICT (manga_id, number) DO UPDATE SET
          volume = excluded.volume,
          sources = array_remove(array_remove(t.sources, ${INFERRED_VOLUME}), ${WIKIPEDIA})
            || excluded.sources,
          updated_at = now()
        WHERE t.volume IS DISTINCT FROM excluded.volume
          OR NOT (${WIKIPEDIA} = ANY(t.sources))
          OR ${INFERRED_VOLUME} = ANY(t.sources)
      `)
      await saveVolumeChanges(tx, await findVolumeChanges(tx, [mangaId]))
      return written.rowCount ?? 0
    })
  },
})
