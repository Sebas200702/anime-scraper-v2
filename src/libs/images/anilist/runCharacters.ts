import type { NewMedia } from '../../../types/index.js'
import { type AnilistClient, AnilistRequestError } from './client.js'
import { chunk, forEachConcurrent } from './concurrency.js'
import { parseCharacterImages } from './parse.js'
import { characterImagesQuery } from './queries.js'
import type { RunContext, RunSummary } from './runTypes.js'
import { loadCharacterTargets } from './targets.js'
import { addReports, emptyReport, insertImages } from './writeImages.js'

const BATCH = 50

/** Missing + alternative character posters by `character_external.anilist_id`. */
export const runCharacters = async (
  client: AnilistClient,
  ctx: RunContext
): Promise<RunSummary> => {
  const targets = await loadCharacterTargets(ctx.limit, ctx.includeStored)
  const batches = chunk(targets, BATCH)
  let report = emptyReport()
  let failedBatches = 0
  let notFound = 0
  let done = 0

  const { aborted } = await forEachConcurrent(
    batches,
    ctx.concurrency,
    async (batch) => {
      try {
        const request = characterImagesQuery(batch.map((t) => t.anilistId))
        const result = await client.query(
          'characters',
          request.query,
          request.variables
        )
        const images = parseCharacterImages({ data: result.data })
        const items: NewMedia[] = []
        for (const t of batch) {
          const src = images.get(t.anilistId)
          if (!src) notFound++
          else
            items.push({
              entityType: 'character',
              entityId: t.characterId,
              mediaType: 'poster',
              size: null,
              src,
            })
        }
        // Await first: reading `report` before the await would drop concurrent updates.
        const batchReport = await insertImages(items, { dry: ctx.dry })
        report = addReports(report, batchReport)
      } catch (error) {
        if (!(error instanceof AnilistRequestError)) throw error
        failedBatches++
      }
      ctx.progress('characters', ++done, batches.length)
    }
  )

  return {
    entity: 'characters',
    scanned: targets.length,
    notFound,
    failedBatches,
    aborted,
    report,
  }
}
