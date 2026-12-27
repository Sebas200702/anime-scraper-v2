/** `enrich:wikidata-facts`, one entry per kind. */
import type { ExtraKind } from '../../../types/wikidataExtras.js'
import type { FactKind } from '../../../types/wikidataFacts.js'
import type { db as Database } from '../../db.js'
import type { SparqlClient } from '../../images/wikidata/client.js'
import type { ProcessedSet } from '../../images/wikidata/state.js'
import { findCatalogShared } from '../../wikidata-facts/extras/catalog.js'
import { runExtras } from '../../wikidata-facts/extras/run.js'
import { createExtrasStore } from '../../wikidata-facts/extras/store.js'
import { runFacts } from '../../wikidata-facts/run.js'
import { createFactsStore } from '../../wikidata-facts/store.js'
import type { Step } from '../types.js'
import { memoRows, sumFilled } from './shared.js'

/** The database holds the memory, not the file cache's marks. */
const unmarked: ProcessedSet = {
  has: () => false,
  add: () => {},
  size: () => 0,
  save: async () => {},
}

const lacking = (row: object) =>
  Object.values(row).some((value) => value === null)

export const wikidataStep = (
  db: typeof Database,
  client: Pick<SparqlClient, 'query'>,
  name: 'staff' | 'character' | 'producer' | 'artist'
): Step => {
  const factKind = name === 'artist' ? undefined : (name as FactKind)
  const extraKind = name === 'character' ? undefined : (name as ExtraKind)
  const facts = createFactsStore(db)
  const extras = createExtrasStore(db)
  const factRows = memoRows(
    async () => (factKind ? facts.load(factKind) : []),
    (e) => e.id
  )
  const extraRows = memoRows(
    async () => (extraKind ? extras.load(extraKind) : []),
    (e) => e.id
  )
  const shared = { client, processed: unmarked, dry: false, fresh: true }
  let sharedProfiles: Promise<Set<string>> | undefined
  const blocked = () =>
    (sharedProfiles ??= findCatalogShared(client, extras.load))
  return {
    name: `wikidata:${name}`,
    intervalDays: 90,
    batch: 2_000,
    async candidates() {
      const open = [
        ...(await factRows.all()).filter((e) => lacking(e.current)),
        ...(await extraRows.all()).filter(lacking),
      ]
      return [...new Set(open.map((e) => e.id))]
    },
    async run(ids) {
      let filled = 0
      let skippedChunks = 0
      if (factKind) {
        const report = await runFacts([factKind], {
          ...shared,
          store: { ...facts, load: () => factRows.pick(ids) },
        })
        const kind = report[factKind]!
        filled += sumFilled(kind.fields)
        skippedChunks += kind.failedChunks
      }
      if (extraKind) {
        const report = await runExtras([extraKind], {
          ...shared,
          // Judged on every person, not on the due ones. It throws when the
          // evidence cannot be read, so nothing is stored without it.
          ...(extraKind === 'producer' ? {} : { blocked: await blocked() }),
          store: { ...extras, load: () => extraRows.pick(ids) },
        })
        const kind = report[extraKind]!
        filled += sumFilled(kind.fields) + kind.linksAdded
        skippedChunks += kind.failedChunks
      }
      // Which rows a skipped query held is not reported: ask all again.
      return { filled, failed: skippedChunks ? ids : [] }
    },
  }
}
