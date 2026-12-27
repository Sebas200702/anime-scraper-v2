import type {
  Entity,
  FactField,
  FactKind,
  FactsReport,
  FactsStore,
} from '../../types/wikidataFacts.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import {
  MAX_VALUES_PER_QUERY,
  type SparqlJson,
  chunk,
} from '../images/wikidata/sparql.js'
import { runSplitting } from '../images/wikidata/split.js'
import type { ProcessedSet } from '../images/wikidata/state.js'
import { loadKnown } from './known.js'
import { matchEntity } from './match.js'
import { type ItemsById, parseFacts } from './parse.js'
import { ID_PROPERTIES, type IdSource, buildFactsQuery } from './sparql.js'
import {
  type Pending,
  emptyKindReport,
  fieldCount,
  tallyEntity,
} from './tally.js'

export interface FactsDeps {
  client: Pick<SparqlClient, 'query'>
  store: FactsStore
  processed: ProcessedSet
  dry: boolean
  limit?: number
  /** Ignore resume marks (the writes stay fill-only). */
  fresh?: boolean
  log?: (line: string) => void
}

/** A skipped chunk means the run is incomplete. */
export const exitCodeFor = (report: FactsReport): 0 | 1 =>
  Object.values(report).some((kind) => kind.failedChunks > 0) ? 1 : 0

const lookup = async (
  deps: FactsDeps,
  kind: FactKind,
  source: IdSource,
  part: Entity[],
  idOf: (source: IdSource, entity: Entity) => number[]
): Promise<ItemsById> => {
  const ids = part.flatMap((e) => idOf(source, e))
  if (ids.length === 0) return new Map()
  const json: SparqlJson = await deps.client.query(
    buildFactsQuery(kind, source, ids)
  )
  return parseFacts(json, new Set(ids))
}

/**
 * Wikidata facts for entities with an exact id, written into empty columns.
 * The `limit` window is applied before the resume marks, so repeating a
 * limited run does not move on to new entities.
 */
export const runFacts = async (
  kinds: FactKind[],
  deps: FactsDeps
): Promise<FactsReport> => {
  const log = deps.log ?? (() => {})
  const out: FactsReport = {}
  for (const kind of kinds) {
    const report = emptyKindReport()
    out[kind] = report
    const window = await deps.store.load(kind, deps.limit)
    const targets = deps.fresh
      ? window
      : window.filter((e) => !deps.processed.has(`${kind}:${e.id}`))
    report.targets = targets.length

    if (!targets.length) continue
    const known = await loadKnown(deps.client, ID_PROPERTIES[kind])
    const parts = known
      .split(targets)
      .flatMap((some) => chunk(some, MAX_VALUES_PER_QUERY))
    for (const part of parts) {
      await runSplitting(part, {
        run: async (entities) => ({
          byMal: await lookup(deps, kind, 'mal', entities, known.idOf),
          byAnilist: await lookup(deps, kind, 'anilist', entities, known.idOf),
        }),
        onSplit: (p) => log(`${kind}: ${p.length} rows failed, splitting`),
        onSkip: (p, error) => {
          report.failedChunks++
          log(`${kind}: skipped ${p.length} rows (${String(error)})`)
        },
        done: async (entities, { byMal, byAnilist }) => {
          const pending: Pending = {}
          for (const entity of entities) {
            const match = matchEntity(entity, byMal, byAnilist)
            tallyEntity(kind, entity, match, report, pending)
          }
          for (const [name, rows] of Object.entries(pending)) {
            const field = name as FactField
            fieldCount(report, field).filled += deps.dry
              ? rows.length
              : await deps.store.fill(kind, field, rows)
          }
          if (!deps.dry) {
            for (const e of entities) deps.processed.add(`${kind}:${e.id}`)
            await deps.processed.save()
          }
          log(
            `${kind}: ${entities.length} rows done (${report.matched} matched)`
          )
        },
      })
    }
  }
  return out
}
