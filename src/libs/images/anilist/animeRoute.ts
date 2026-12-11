import { type AnilistClient, AnilistRequestError } from './client.js'
import { forEachConcurrent } from './concurrency.js'
import { matchAnimeStaff } from './matchAnimeStaff.js'
import { parseMediaStaff } from './parse.js'
import { mediaStaffQuery } from './queries.js'
import type { RunContext } from './runTypes.js'
import { groupBy, prioritized } from './staffGrouping.js'
import type { StaffMappingBook } from './staffMapping.js'
import { loadAnimeStaff, loadStaffNames } from './staffTargets.js'

const MAX_STAFF_PAGES = 4

export const animeRoute = async (
  client: AnilistClient,
  ctx: RunContext,
  book: StaffMappingBook
) => {
  const rows = (await loadAnimeStaff()).filter(
    (r) => !book.hasEvidence(r.staffId)
  )
  const picked = prioritized(groupBy(rows, (r) => r.anilistAnimeId)).slice(
    0,
    ctx.limit
  )
  const names = await loadStaffNames([
    ...new Set(picked.flatMap(([, rs]) => rs.map((r) => r.staffId))),
  ])
  let failed = 0
  let done = 0

  const { aborted } = await forEachConcurrent(
    picked,
    ctx.concurrency,
    async ([anilistAnimeId, group]) => {
      try {
        const nodes = []
        for (let page = 1; page <= MAX_STAFF_PAGES; page++) {
          const request = mediaStaffQuery(anilistAnimeId, page)
          const result = await client.query(
            'staff',
            request.query,
            request.variables
          )
          const parsed = parseMediaStaff({ data: result.data })
          if (!parsed) break
          nodes.push(...parsed.nodes)
          if (!parsed.hasNextPage) break
        }
        const ours = [...new Set(group.map((r) => r.staffId))].map(
          (staffId) => ({
            staffId,
            names: names.get(staffId) ?? [],
          })
        )
        const { matches, ambiguous } = matchAnimeStaff(ours, nodes)
        for (const m of matches)
          book.addMatch({ ...m, work: anilistAnimeId, rule: 'anime-staff' })
        for (const a of ambiguous)
          book.addAmbiguity({ ...a, work: anilistAnimeId })
      } catch (error) {
        if (!(error instanceof AnilistRequestError)) throw error
        failed++
      }
      ctx.progress('staff:anime', ++done, picked.length)
    }
  )
  return { scanned: picked.length, failed, aborted }
}
