import { eq } from 'drizzle-orm'
/**
 * Fuente `mangaMetadata`: el manager carga `services/{fuente}.js`.
 *
 * Catálogo de metadatos de capítulos y de publicación de un manga (MangaBaka,
 * MangaUpdates, MangaDex). Solo metadatos: ningún link de lectura ni `ref` de
 * proveedor (eso sigue bajo demanda en `libs/manga-providers`).
 */
import { proxyManager } from '../core/proxyManager.js'
import { db } from '../libs/db.js'
import {
  type GatheredMetadata,
  createGetJson,
  gatherMangaMetadata,
  useMetadataProxyPool,
} from '../libs/manga-metadata/index.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import type { ProxyTarget } from '../libs/transport.js'
import { manga, mangaTitleSynonym } from '../schemas/manga.js'
import { mangaExternalIds } from '../schemas/mangaExternal.js'
import type { ScrapingTask } from '../types/index.js'

const MAX_TITLES = 5

const loadContext = async (mangaId: number) => {
  const [row] = await db
    .select({
      title: manga.title,
      titleEnglish: manga.titleEnglish,
      mangadexId: mangaExternalIds.mangadexId,
      mangaupdatesId: mangaExternalIds.mangaupdatesId,
      mangabakaId: mangaExternalIds.mangabakaId,
    })
    .from(manga)
    .leftJoin(mangaExternalIds, eq(mangaExternalIds.mangaId, manga.malId))
    .where(eq(manga.malId, mangaId))
    .limit(1)
  if (!row) return undefined
  const synonyms = await db
    .select({ title: mangaTitleSynonym.title })
    .from(mangaTitleSynonym)
    .where(eq(mangaTitleSynonym.mangaId, mangaId))
    .limit(MAX_TITLES)
  const titles = [row.title, row.titleEnglish, ...synonyms.map((s) => s.title)]
  return {
    mangaId,
    titles: [...new Set(titles.filter((t): t is string => Boolean(t)))],
    ids: {
      ...(row.mangadexId ? { mangadexId: row.mangadexId } : {}),
      ...(row.mangaupdatesId ? { mangaupdatesId: row.mangaupdatesId } : {}),
      ...(row.mangabakaId ? { mangabakaId: row.mangabakaId } : {}),
    },
  }
}

// Blocked-proxy swaps draw from the healthy pool.
useMetadataProxyPool(() =>
  proxyManager.getAvailableProxies().map((proxy) => proxy.url)
)

export const fetchMangaMetadata = async (
  task: ScrapingTask,
  proxy?: ProxyTarget
): Promise<GatheredMetadata> => {
  const { mangaId } = task.payload as { mangaId?: number }
  if (!mangaId) throw new SkippedTaskError('missing:mangaId')
  const context = await loadContext(mangaId)
  if (!context) throw new SkippedTaskError(`missing:manga:${mangaId}`)
  return gatherMangaMetadata(context, createGetJson(proxy), (event, detail) =>
    console.warn(`⚠️  mangaMetadata ${event}`, { mangaId, ...detail })
  )
}
