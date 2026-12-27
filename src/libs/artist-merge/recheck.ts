/** The evidence of one planned entry, read again from its rows. */
import type { Collab, Ident, MergeGroup } from '../../types/artistMerge.js'
import type { ThemesEntry } from '../../types/artistMerge.js'
import { type Names, loadRows } from './load.js'
import { fold } from './names.js'
import type { Tx } from './ops.js'
import { buildPlan } from './plan.js'
import { collabParts, memberCheck } from './relations.js'

export interface Checks {
  merge(tx: Tx, group: MergeGroup): Promise<boolean>
  collab(tx: Tx, collab: Collab): Promise<boolean>
  member(tx: Tx, group: Ident, member: Ident): Promise<boolean>
  unlink(tx: Tx, group: Ident, member: Ident): Promise<boolean>
}

export const createChecks = (
  names: Map<number, Names>,
  themes: ThemesEntry[]
): Checks => {
  const load = (tx: Tx, rows: Ident[]) =>
    loadRows(
      tx,
      names,
      rows.map((r) => r.id)
    )
  const listed = memberCheck(themes)
  const relation = async (tx: Tx, group: Ident, member: Ident) => {
    const rows = await load(tx, [group, member])
    const band = rows.find((r) => r.id === group.id)
    const person = rows.find((r) => r.id === member.id)
    return band && person ? listed(person, band) : null
  }
  return {
    async merge(tx, group) {
      const again = buildPlan(
        await load(tx, [group.keep, ...group.drop]),
        themes
      )
      const found = again.merges.find(
        (g) => g.keep.id === group.keep.id && g.source === group.source
      )
      const held = new Set(found?.drop.map((r) => r.id))
      return (
        held.size === group.drop.length &&
        group.drop.every((r) => held.has(r.id))
      )
    },
    async collab(tx, { row, parts }) {
      const rows = await load(tx, [row, ...parts])
      const mine = rows.find((r) => r.id === row.id)
      if (!mine) return false
      const found = collabParts(mine, (name) =>
        rows.filter((r) => fold(r.name) === name)
      )
      return parts.every((p) => found.some((f) => f.id === p.id))
    },
    member: async (tx, group, member) =>
      (await relation(tx, group, member)) === 'member',
    unlink: async (tx, group, member) =>
      (await relation(tx, group, member)) === 'stage',
  }
}
