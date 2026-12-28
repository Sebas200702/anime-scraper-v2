import type {
  ExtraEntity,
  ExtraField,
  ExtraKind,
  ExtrasReport,
  ExtrasStore,
  ItemClaims,
} from '../../../types/wikidataExtras.js'
import type { SparqlClient } from '../../images/wikidata/client.js'
import { chunk } from '../../images/wikidata/sparql.js'
import { runSplitting } from '../../images/wikidata/split.js'
import type { ProcessedSet } from '../../images/wikidata/state.js'
import { loadKnown } from '../known.js'
import { matchEntity } from '../match.js'
import type { IdSource } from '../sparql.js'
import { parseExtras } from './parse.js'
import { PROPERTIES, buildExtrasQuery, hasSource } from './query.js'
import { findSharedProfiles } from './shared.js'
import { type Queued, emptyExtrasReport, tallyExtras } from './tally.js'

export interface ExtrasDeps {
  store: ExtrasStore
  client: Pick<SparqlClient, 'query'>
  processed: ProcessedSet
  dry: boolean
  limit?: number
  fresh: boolean
  log?: (line: string) => void
  /** Shared profiles known from a wider set than the one being written. */
  blocked?: ReadonlySet<string>
}

/** Ids per query: every link is a row of its own, so chunks stay small. */
const CHUNK = 200

const runPass = async (
  kinds: ExtraKind[],
  deps: ExtrasDeps,
  blocked: ReadonlySet<string>
): Promise<ExtrasReport> => {
  const log = deps.log ?? (() => {})
  const lookup = async (
    kind: ExtraKind,
    source: IdSource,
    part: ExtraEntity[],
    idOf: (source: IdSource, entity: ExtraEntity) => number[]
  ) => {
    const ids = part.flatMap((e) => idOf(source, e))
    if (ids.length === 0 || !hasSource(kind, source))
      return new Map<number, Map<string, ItemClaims>>()
    const json = await deps.client.query(buildExtrasQuery(kind, source, ids))
    return parseExtras(json, new Set(ids))
  }

  const out: ExtrasReport = {}
  for (const kind of kinds) {
    const report = emptyExtrasReport()
    out[kind] = report
    const mark = (e: ExtraEntity) => `extra:${kind}:${e.id}`
    const window = await deps.store.load(kind, deps.limit)
    const targets = deps.fresh
      ? window
      : window.filter((e) => !deps.processed.has(mark(e)))
    report.targets = targets.length

    if (!targets.length) continue
    const known = await loadKnown(deps.client, PROPERTIES[kind])
    const parts = known.split(targets).flatMap((some) => chunk(some, CHUNK))
    for (const part of parts) {
      await runSplitting(part, {
        run: async (entities) => ({
          byMal: await lookup(kind, 'mal', entities, known.idOf),
          byAnilist: await lookup(kind, 'anilist', entities, known.idOf),
        }),
        onSplit: (p) => log(`${kind}+: ${p.length} rows failed, splitting`),
        onSkip: (p, error) => {
          report.failedChunks++
          log(`${kind}+: skipped ${p.length} rows (${String(error)})`)
        },
        done: async (entities, { byMal, byAnilist }) => {
          const queued: Queued = { fields: {}, links: [] }
          for (const entity of entities) {
            const match = matchEntity(entity, byMal, byAnilist)
            if (match.kind === 'conflict') report.conflicts.push(entity.id)
            if (match.kind === 'ambiguous') report.ambiguousIds.push(entity.id)
            if (match.kind !== 'match') continue
            // Before the split the magazine page reads the same row.
            if (entity.shared) {
              report.matched++
              report.reasons.shared_id = (report.reasons.shared_id ?? 0) + 1
              continue
            }
            const item = [
              ...(byMal.get(entity.malId ?? -1) ??
                byAnilist.get(entity.anilistId ?? -1) ??
                []),
            ][0]?.[0]
            tallyExtras(
              kind,
              entity,
              item ?? '',
              match.facts,
              report,
              queued,
              blocked
            )
          }
          for (const [name, rows] of Object.entries(queued.fields)) {
            const field = name as ExtraField
            const count = report.fields[field]
            if (count)
              count.filled += deps.dry
                ? rows.length
                : await deps.store.fill(kind, field, rows)
          }
          if (!deps.dry) {
            report.linksAdded += await deps.store.addLinks(kind, queued.links)
            for (const e of entities) deps.processed.add(mark(e))
            await deps.processed.save()
          }
          log(`${kind}+: ${entities.length} rows done`)
        },
      })
    }
  }
  return out
}

export const runExtras = async (
  kinds: ExtraKind[],
  deps: ExtrasDeps
): Promise<ExtrasReport> => {
  const blocked =
    deps.blocked ??
    (kinds.some((k) => k !== 'producer')
      ? await findSharedProfiles(deps, (people, silent) =>
          runPass(people, silent, new Set())
        )
      : new Set<string>())
  return runPass(kinds, deps, blocked)
}
