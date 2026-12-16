import { and, arrayContains, eq, inArray, sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import type {
  ChapterPurge,
  MangaMetadataResult,
} from '../libs/manga-metadata/index.js'
import { mangaExternalIds } from '../schemas/mangaExternal.js'
import {
  mangaChapterInfo,
  mangaPublicationInfo,
  mangaVolumeInfo,
} from '../schemas/mangaMetadata.js'
import { chunk } from '../utils/chunk.js'

const excluded = (column: { name: string }) =>
  sql.raw(`excluded."${column.name}"`)

/** Keeps a stored value when the new row has none (ids never regress). */
const keep = (column: { name: string }) =>
  sql`coalesce(${excluded(column)}, ${column})`

/** Date, its official flag and its publisher move together, never mixed. */
const withDate = (column: { name: string }) =>
  sql`case when excluded."published_at" is null then ${column} else ${excluded(column)} end`

/**
 * Deletes only what the run proved false, never a chapter that is merely
 * missing from it (MangaDex takedowns remove real chapters).
 */
const purgeChapters = async (mangaId: number, purge: ChapterPurge) => {
  const ofManga = eq(mangaChapterInfo.mangaId, mangaId)
  if (purge.foreignReleases)
    await db
      .delete(mangaChapterInfo)
      .where(
        and(ofManga, arrayContains(mangaChapterInfo.sources, ['mangaupdates']))
      )
  for (const numbers of chunk([...purge.numbers], 1_000))
    await db
      .delete(mangaChapterInfo)
      .where(and(ofManga, inArray(mangaChapterInfo.number, numbers)))
}

/**
 * Guarda el catálogo de metadatos: ids externos (sin pisar uno conocido con
 * `null`), la ficha de publicación, una portada por tomo y una fila por
 * capítulo. Idempotente:
 * upsert por `(manga_id)` y `(manga_id, number)`; solo borra los
 * capítulos que esta misma lectura demostró falsos (`purge`).
 */
export const mangaMetadataRepository = {
  async saveMangaMetadata(results: MangaMetadataResult[]): Promise<number> {
    let written = 0
    for (const result of results) {
      const { mangaId, ids } = result
      if (ids.mangadexId || ids.mangaupdatesId || ids.mangabakaId) {
        await db
          .insert(mangaExternalIds)
          .values({
            mangaId,
            mangadexId: ids.mangadexId ?? null,
            mangaupdatesId: ids.mangaupdatesId ?? null,
            mangabakaId: ids.mangabakaId ?? null,
          })
          .onConflictDoUpdate({
            target: mangaExternalIds.mangaId,
            set: {
              mangadexId: keep(mangaExternalIds.mangadexId),
              mangaupdatesId: keep(mangaExternalIds.mangaupdatesId),
              mangabakaId: keep(mangaExternalIds.mangabakaId),
              updatedAt: sql`now()`,
            },
          })
      }

      if (result.publication) {
        const row = { mangaId, ...result.publication }
        await db
          .insert(mangaPublicationInfo)
          .values(row)
          .onConflictDoUpdate({
            target: mangaPublicationInfo.mangaId,
            set: { ...result.publication, updatedAt: sql`now()` },
          })
      }

      for (const batch of chunk([...result.volumes], 1_000)) {
        await db
          .insert(mangaVolumeInfo)
          .values(
            batch.map((volume) => ({
              mangaId,
              volume: volume.volume,
              coverUrl: volume.coverUrl,
              coverLocale: volume.coverLocale ?? null,
              sources: ['mangadex'],
            }))
          )
          .onConflictDoUpdate({
            target: [mangaVolumeInfo.mangaId, mangaVolumeInfo.volume],
            set: {
              coverUrl: keep(mangaVolumeInfo.coverUrl),
              coverLocale: keep(mangaVolumeInfo.coverLocale),
              sources: excluded(mangaVolumeInfo.sources),
              updatedAt: sql`now()`,
            },
          })
      }

      if (result.purge) await purgeChapters(mangaId, result.purge)
      for (const batch of chunk(result.chapters, 1_000)) {
        await db
          .insert(mangaChapterInfo)
          .values(batch.map((chapter) => ({ mangaId, ...chapter })))
          .onConflictDoUpdate({
            target: [mangaChapterInfo.mangaId, mangaChapterInfo.number],
            set: {
              volume: keep(mangaChapterInfo.volume),
              title: keep(mangaChapterInfo.title),
              titleNative: keep(mangaChapterInfo.titleNative),
              publishedAt: keep(mangaChapterInfo.publishedAt),
              publishedOfficial: withDate(mangaChapterInfo.publishedOfficial),
              publishedBy: withDate(mangaChapterInfo.publishedBy),
              pageCount: keep(mangaChapterInfo.pageCount),
              sources: excluded(mangaChapterInfo.sources),
              updatedAt: sql`now()`,
            },
          })
        written += batch.length
      }
    }
    return written
  },
}
