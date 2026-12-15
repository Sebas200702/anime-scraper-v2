import {
  type GatheredMetadata,
  type MangaMetadataResult,
  mergeChapterFacts,
  mergePublication,
} from '../libs/manga-metadata/index.js'
import type { ScrapingTask } from '../types/index.js'

/**
 * Funde lo reunido de un manga en las filas de `manga_chapter_info` (una por
 * número de capítulo) y `manga_publication_info`. Puro.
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
    publication: mergePublication(raw, chapters),
  }
}
