/** Wikidata claims of every target, by exact id, cached and in chunks. */
import type { EntityKind, Target } from '../../types/entityFacts.js'
import type { ItemClaims } from '../../types/wikidataExtras.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import { chunk } from '../images/wikidata/sparql.js'
import { runSplitting } from '../images/wikidata/split.js'
import { parseExtras } from '../wikidata-facts/extras/parse.js'
import { matchEntity } from '../wikidata-facts/match.js'
import type { IdSource } from '../wikidata-facts/sparql.js'
import { ID_PROPERTIES, buildFactsQuery, buildIdsQuery } from './query.js'

/** Ids per query: every value is a row of its own, so chunks stay small. */
const CHUNK = 150

export interface Found {
  item: string
  claims: ItemClaims
}

export interface Lookup {
  found: Map<number, Found>
  failedChunks: number
  conflicts: number
  ambiguous: number
}

export const lookupClaims = async (
  kind: EntityKind,
  targets: Target[],
  client: Pick<SparqlClient, 'query'>,
  log: (line: string) => void
): Promise<Lookup> => {
  const out: Lookup = {
    found: new Map(),
    failedChunks: 0,
    conflicts: 0,
    ambiguous: 0,
  }
  // One list per property first: only ids Wikidata knows are asked about.
  const known = new Map<IdSource, Set<number>>()
  for (const source of ['mal', 'anilist'] as const) {
    const property = ID_PROPERTIES[kind][source]
    if (property) {
      const json = await client.query(buildIdsQuery(property))
      known.set(
        source,
        new Set(
          (json.results?.bindings ?? []).map((row) => Number(row.id?.value))
        )
      )
    }
  }
  const idOf = (source: IdSource, target: Target): number[] => {
    const id = source === 'mal' ? target.malId : target.anilistId
    return id !== null && known.get(source)?.has(id) ? [id] : []
  }
  const listed = targets.filter(
    (t) => idOf('mal', t).length + idOf('anilist', t).length > 0
  )
  const ask = async (source: IdSource, part: Target[]) => {
    const ids = part.flatMap((t) => idOf(source, t))
    if (ids.length === 0) return new Map<number, Map<string, ItemClaims>>()
    const json = await client.query(buildFactsQuery(kind, source, ids))
    return parseExtras(json, new Set(ids))
  }
  let done = 0
  for (const part of chunk(listed, CHUNK)) {
    await runSplitting(part, {
      run: async (some) => ({
        byMal: await ask('mal', some),
        byAnilist: await ask('anilist', some),
      }),
      onSplit: (p) => log(`${kind}: ${p.length} rows failed, splitting`),
      onSkip: (p, error) => {
        out.failedChunks++
        log(`${kind}: skipped ${p.length} rows (${String(error)})`)
      },
      done: async (some, { byMal, byAnilist }) => {
        for (const target of some) {
          const match = matchEntity(target, byMal, byAnilist)
          if (match.kind === 'conflict') out.conflicts++
          if (match.kind === 'ambiguous') out.ambiguous++
          if (match.kind !== 'match') continue
          const items =
            byMal.get(target.malId ?? -1) ??
            byAnilist.get(target.anilistId ?? -1)
          const item = [...(items?.keys() ?? [])][0] ?? ''
          out.found.set(target.id, { item, claims: match.facts })
        }
        done += some.length
        if (done % 3_000 < some.length) log(`${kind}: ${done} rows`)
      },
    })
  }
  return out
}
