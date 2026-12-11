import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { NewMedia } from '../../../types/index.js'
import { animeRoute } from './animeRoute.js'
import type { AnilistClient } from './client.js'
import type { RunContext, RunSummary } from './runTypes.js'
import { StaffMappingBook } from './staffMapping.js'
import { setStaffAnilistIds } from './staffTargets.js'
import { voiceRoute } from './voiceRoute.js'
import { insertImages } from './writeImages.js'

/** Maps our staff to AniList staff (voice route, then anime-staff route) and stores their images. */
export const runStaff = async (
  client: AnilistClient,
  ctx: RunContext
): Promise<RunSummary> => {
  const book = new StaffMappingBook()
  const voice = await voiceRoute(client, ctx, book)
  const anime = voice.aborted
    ? { scanned: 0, failed: 0, aborted: true }
    : await animeRoute(client, ctx, book)
  const { accepted, ambiguous } = book.resolve()

  const items: NewMedia[] = accepted
    .filter((a) => a.image)
    .map((a) => ({
      entityType: 'staff',
      entityId: a.staffId,
      mediaType: 'poster',
      size: null,
      src: a.image!,
    }))
  const report = await insertImages(items, { dry: ctx.dry })
  const idsWritten = ctx.dry ? 0 : await setStaffAnilistIds(accepted)

  await mkdir(ctx.reportDir, { recursive: true })
  await writeFile(
    join(ctx.reportDir, 'staff-accepted.json'),
    JSON.stringify(accepted, null, 2)
  )
  await writeFile(
    join(ctx.reportDir, 'staff-ambiguous.json'),
    JSON.stringify(ambiguous, null, 2)
  )

  return {
    entity: 'staff',
    scanned: voice.scanned + anime.scanned,
    notFound: 0,
    failedBatches: voice.failed + anime.failed,
    aborted: voice.aborted || anime.aborted,
    report,
    extra: {
      mapped: accepted.length,
      mappedHigh: accepted.filter((a) => a.confidence === 'high').length,
      mappedMedium: accepted.filter((a) => a.confidence === 'medium').length,
      ambiguous: ambiguous.length,
      staffAnilistIdsWritten: idsWritten,
      voiceCharacters: voice.scanned,
      animeScanned: anime.scanned,
    },
  }
}
