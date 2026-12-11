import { type AnilistClient, AnilistRequestError } from './client.js'
import { chunk, forEachConcurrent } from './concurrency.js'
import { parseMangaImages } from './parse.js'
import { mangaImagesQuery } from './queries.js'
import type { RunContext, RunSummary } from './runTypes.js'
import { insertMangaMedia, loadStoredMangaKeys } from './storedKeys.js'
import { loadMangaTargets } from './targets.js'
import {
  MANGA_PRIORITY,
  addReports,
  buildMangaRows,
  emptyReport,
} from './writeImages.js'

/** Manga covers (extraLarge) and banners by `manga_external_ids.anilist_id`. */
export const runManga = async (
  client: AnilistClient,
  ctx: RunContext
): Promise<RunSummary> => {
  const targets = await loadMangaTargets(ctx.limit)
  const batches = chunk(targets, 50)
  let report = emptyReport()
  let failedBatches = 0
  let notFound = 0
  let done = 0

  const { aborted } = await forEachConcurrent(
    batches,
    ctx.concurrency,
    async (batch) => {
      try {
        const request = mangaImagesQuery(batch.map((t) => t.anilistId))
        const result = await client.query(
          'manga',
          request.query,
          request.variables
        )
        const images = parseMangaImages({ data: result.data })
        const items = []
        for (const t of batch) {
          const found = images.get(t.anilistId)
          if (!found) notFound++
          else items.push({ mangaId: t.mangaId, ...found })
        }
        const built = buildMangaRows(items)
        const stored = await loadStoredMangaKeys(built.rows)
        const fresh = built.rows.filter(
          (r) => !stored.has(`${r.mangaId}|${r.mediaType}|${r.src}`)
        )
        const inserted = ctx.dry
          ? 0
          : await insertMangaMedia(fresh, MANGA_PRIORITY)
        report = addReports(report, {
          found: built.found,
          placeholderSkipped: built.placeholderSkipped,
          alreadyStored: built.rows.length - fresh.length,
          wouldInsert: fresh.length,
          inserted,
        })
      } catch (error) {
        if (!(error instanceof AnilistRequestError)) throw error
        failedBatches++
      }
      ctx.progress('manga', ++done, batches.length)
    }
  )

  return {
    entity: 'manga',
    scanned: targets.length,
    notFound,
    failedBatches,
    aborted,
    report,
  }
}
