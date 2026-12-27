/** Counts one matched entity and queues what its empty columns can take. */
import type {
  EntityLinkRow,
  ExtraEntity,
  ExtraField,
  ExtraKind,
  ExtrasKindReport,
  ItemClaims,
} from '../../../types/wikidataExtras.js'
import { linksOf } from './links.js'
import { profileKey } from './shared.js'
import { valuesOf } from './values.js'

export interface Queued {
  fields: Partial<Record<ExtraField, { id: number; value: string | number }[]>>
  links: EntityLinkRow[]
}

/** Matched entities between two report samples. */
const SAMPLE_EVERY = 61

export const emptyExtrasReport = (): ExtrasKindReport => ({
  targets: 0,
  matched: 0,
  failedChunks: 0,
  conflicts: [],
  ambiguousIds: [],
  fields: {},
  links: {},
  linksAdded: 0,
  reasons: {},
  samples: [],
})

export const tallyExtras = (
  kind: ExtraKind,
  entity: ExtraEntity,
  item: string,
  claims: ItemClaims,
  report: ExtrasKindReport,
  queued: Queued,
  blocked: ReadonlySet<string>
): void => {
  report.matched++
  const bump = (reason: string) => {
    report.reasons[reason] = (report.reasons[reason] ?? 0) + 1
  }
  const filled: Record<string, string | number> = {}
  for (const [name, result] of Object.entries(valuesOf(kind, claims, entity))) {
    const field = name as ExtraField
    if (!result) continue
    report.fields[field] ??= { found: 0, filled: 0, ambiguous: 0 }
    const count = report.fields[field]
    if ('ambiguous' in result) count.ambiguous++
    else if ('unusable' in result) bump(result.unusable)
    else {
      count.found++
      if (entity.current[field]) bump('already_set')
      else {
        queued.fields[field] ??= []
        queued.fields[field].push({ id: entity.id, value: result.value })
        filled[field] = result.value
      }
    }
  }
  const pairs = [...claims].flatMap(([prop, values]) =>
    [...values.values()].map((c): [string, string] => [prop, c.value])
  )
  // A studio's official site has its own column.
  const links = linksOf(pairs).filter((l) => {
    if (kind === 'producer') return l.site !== 'Official website'
    if (l.site === 'Wikipedia' || !blocked.has(profileKey(l.url))) return true
    bump('shared_profile')
    return false
  })
  for (const link of links) {
    report.links[link.site] = (report.links[link.site] ?? 0) + 1
    queued.links.push({ id: entity.id, ...link })
    filled[link.site] = link.url
  }
  if (Object.keys(filled).length === 0) return
  if (report.matched % SAMPLE_EVERY === 1)
    report.samples.push({
      id: entity.id,
      name: entity.name,
      item,
      values: filled,
    })
}
