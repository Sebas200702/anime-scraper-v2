import type { Db } from './load.js'
/** Totals of a dry run, or the writes of a real one. */
import type { Built } from './run.js'
import {
  addAwards,
  addFacts,
  addIds,
  addMembers,
  addStaffLinks,
  fillColumn,
} from './store.js'

const isBlank = (value: unknown) =>
  value === null || value === undefined || value === ''

export interface Totals {
  columns: Record<string, number>
  facts: Record<string, number>
  ids: Record<string, number>
  members: number
  links: number
}

export const writeRecords = async (
  built: Built,
  db: Db,
  dry: boolean
): Promise<Totals> => {
  const totals: Totals = {
    columns: {},
    facts: {},
    ids: {},
    members: built.members.length,
    links: built.links.length,
  }
  const add = (into: Record<string, number>, key: string, n: number) => {
    into[key] = (into[key] ?? 0) + n
  }
  for (const kind of new Set(built.records.map((r) => r.kind))) {
    const records = built.records.filter((r) => r.kind === kind)
    const columns = new Map<string, { id: number; value: string | number }[]>()
    for (const { target, draft } of records)
      for (const [column, value] of Object.entries(draft.columns)) {
        if (!isBlank(target.current[column])) continue
        columns.set(column, [
          ...(columns.get(column) ?? []),
          { id: target.id, value },
        ])
      }
    const facts = records.flatMap(({ target, draft }) =>
      draft.facts.map((f) => ({
        ...f,
        id: target.id,
        position: f.position ?? 0,
      }))
    )
    const ids = records.flatMap(({ target, draft }) =>
      draft.ids.map((i) => ({ ...i, id: target.id }))
    )
    for (const [column, rows] of columns)
      add(
        totals.columns,
        `${kind}.${column}`,
        dry ? rows.length : await fillColumn(db, kind, column, rows)
      )
    if (dry) {
      for (const f of facts) add(totals.facts, `${kind}.${f.kind}`, 1)
      for (const i of ids) add(totals.ids, `${kind}.${i.source}`, 1)
    } else {
      add(totals.facts, kind, await addFacts(db, kind, facts))
      add(totals.ids, kind, await addIds(db, kind, ids))
    }
  }
  if (!dry) {
    totals.members = await addMembers(db, built.members)
    totals.links = await addStaffLinks(db, built.links)
  }
  return totals
}

/** Only awards and their details; nothing else of the records is written. */
export const writeAwards = async (built: Built, db: Db, dry: boolean) => {
  const out: Record<string, unknown> = {}
  for (const kind of new Set(built.records.map((r) => r.kind))) {
    const rows = built.records
      .filter((r) => r.kind === kind)
      .flatMap(({ target, draft }) =>
        draft.facts
          .filter((f) => f.kind === 'award')
          .map((f) => ({ ...f, id: target.id, position: f.position ?? 0 }))
      )
    out[kind] = {
      read: rows.length,
      withYear: rows.filter((r) => r.details?.some((d) => d.year)).length,
      withWork: rows.filter((r) => r.details?.some((d) => d.work)).length,
      ...(dry ? {} : await addAwards(db, kind, rows)),
    }
  }
  return out
}
