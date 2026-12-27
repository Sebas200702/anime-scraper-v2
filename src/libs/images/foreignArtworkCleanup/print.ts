/** Dry-run counts. */
import type { Catalogue } from '../foreignArtwork/data.js'
import type { PlanResult } from './plan.js'
import { TASK_KINDS } from './sqlTasks.js'

const count = <T>(items: readonly T[], key: (item: T) => string) => {
  const out: Record<string, number> = {}
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1
  return out
}

export const printPlan = (result: PlanResult, catalogue: Catalogue) => {
  const { plan, lost, dates, kept, lastPosters } = result
  const title = (id: number) => catalogue.anime.get(id)?.title ?? '?'
  const members = (id: number) => catalogue.anime.get(id)?.members ?? 0
  console.log('media rows to delete:', plan.media.length)
  console.log(
    '  by source:',
    count(plan.media, (m) => m.source)
  )
  console.log(
    '  by type:',
    count(plan.media, (m) => m.mediaType)
  )
  console.log(
    `  kept: ${result.shared} shared with a legitimate owner, ${lastPosters.length} last posters; ${result.missing} audited ids not in the DB`
  )
  for (const row of lastPosters)
    console.log(`  LAST POSTER ${row.animeId} ${title(row.animeId)} ${row.src}`)
  console.log(
    'ids:',
    count(plan.ids, (c) => {
      const action = c.newId ? 'replace' : 'null'
      return `${c.provider} ${c.stored ? action : 'not stored (tasks only)'}`
    })
  )
  console.log(
    '  stored/other-kind kept:',
    count(kept, (k) => k.key.split('-')[0] as string)
  )
  console.log(`task kinds covered: ${TASK_KINDS.map((k) => k[1]).join(', ')}`)
  console.log(
    `episode thumbnails: ${plan.thumbs.length}, titles: ${plan.titles.length}`
  )
  console.log(`air dates NOT touched: ${dates.length}`)
  for (const [id, list] of Object.entries(
    Object.groupBy(dates, (d) => `${d.animeId}`)
  ))
    console.log(
      `  ${id} ${title(Number(id))}: ${list?.map((d) => `#${d.number}=${d.date}`).join(' ')}`
    )
  console.log('anime that lose all art of a type:')
  for (const [type, ids] of Object.entries(lost)) {
    console.log(`  ${type}: ${ids.length}`)
    for (const id of ids.sort((a, b) => members(b) - members(a)).slice(0, 20))
      console.log(`    ${id} ${title(id)} (${members(id)})`)
  }
}
