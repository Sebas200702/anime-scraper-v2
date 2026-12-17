import {
  type GatheredMetadata,
  type MangaMetadataResult,
  mergeChapterFacts,
  mergePublication,
} from '../libs/manga-metadata/index.js'
import type { ScrapingTask } from '../types/index.js'

/**
 * Funde lo reunido de un manga en las filas de `manga_chapter_info` (una por
 * número de capítulo), `manga_volume_info` (portada por tomo, miniatura de
 * sus capítulos) y `manga_publication_info`. Puro.
 */
export const processMangaMetadata = (
  raw: GatheredMetadata,
  _task: ScrapingTask
): MangaMetadataResult => {
  const chapters = mergeChapterFacts(raw.chapters)
  return {
    mangaId: raw.mangaId,
    ids: raw.ids,
    chapters,
    volumes: raw.volumes,
    publication: mergePublication(raw, chapters),
    ...(raw.purge ? { purge: raw.purge } : {}),
  }
}
