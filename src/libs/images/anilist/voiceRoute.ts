import { type AnilistClient, AnilistRequestError } from './client.js'
import { chunk, forEachConcurrent } from './concurrency.js'
import { type OurVoiceRole, pairVoiceActors } from './matchVoiceActors.js'
import { parseVoiceActors } from './parse.js'
import { voiceActorsQuery } from './queries.js'
import type { RunContext } from './runTypes.js'
import { groupBy, prioritized } from './staffGrouping.js'
import type { StaffMappingBook } from './staffMapping.js'
import { loadStaffNames, loadVoiceRoles } from './staffTargets.js'

const VA_BATCH = 10

export const voiceRoute = async (
  client: AnilistClient,
  ctx: RunContext,
  book: StaffMappingBook
) => {
  const rows = await loadVoiceRoles()
  const picked = prioritized(groupBy(rows, (r) => r.anilistCharacterId)).slice(
    0,
    ctx.limit
  )
  const names = await loadStaffNames([
    ...new Set(picked.flatMap(([, rs]) => rs.map((r) => r.staffId))),
  ])
  const batches = chunk(picked, VA_BATCH)
  let failed = 0
  let done = 0

  const { aborted } = await forEachConcurrent(
    batches,
    ctx.concurrency,
    async (batch) => {
      try {
        const result = await client.query(
          'voice',
          voiceActorsQuery(batch.map(([id]) => id)),
          {}
        )
        const actors = parseVoiceActors({ data: result.data })
        for (const [anilistCharacterId, group] of batch) {
          const roles: OurVoiceRole[] = group.map((r) => ({
            characterId: r.characterId,
            staffId: r.staffId,
            language: r.language,
            names: names.get(r.staffId) ?? [],
          }))
          const { matches, ambiguous } = pairVoiceActors(
            roles,
            actors.get(anilistCharacterId) ?? []
          )
          for (const m of matches) book.addMatch({ ...m, work: m.characterId })
          for (const a of ambiguous)
            book.addAmbiguity({ ...a, work: a.characterId })
        }
      } catch (error) {
        if (!(error instanceof AnilistRequestError)) throw error
        failed++
      }
      ctx.progress('staff:voice', ++done, batches.length)
    }
  )
  return { scanned: picked.length, failed, aborted }
}
