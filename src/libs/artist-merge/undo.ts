/**
 * Reverts a run, last entry first. An entry is reverted only when its
 * transaction committed and the database still shows it; inside it, what was
 * written afterwards is left and reported.
 */
import { sql } from 'drizzle-orm'
import type { Ident } from '../../types/artistMerge.js'
import type { Recorded } from './journal.js'
import { type Left, type MergeDb, type Tx, revert } from './ops.js'

const committed = async (db: MergeDb, { xid, done }: Recorded) => {
  if (done) return true
  const { rows } = await db.execute(
    sql`SELECT pg_xact_status(${xid}::xid8) AS status`
  )
  return (rows[0] as { status: string | null }).status === 'committed'
}

const stillMerged = async (tx: Tx, keep: number, drop: Ident[]) => {
  for (const { id } of drop) {
    const { rows } = await tx.execute(
      sql`SELECT 1 FROM artist WHERE id = ${id} AND merged_into = ${keep}`
    )
    if (rows.length > 0) return true
  }
  return false
}

export const undoRun = async (db: MergeDb, records: Recorded[]) => {
  const report = {
    undone: 0,
    skipped: [] as { keep: number; reason: string }[],
    left: [] as (Left & { keep: number })[],
  }
  for (const record of [...records].reverse()) {
    const { kind, ops, drop } = record.entry
    const keep = record.entry.keep.id
    const skip = (reason: string) => report.skipped.push({ keep, reason })
    try {
      if (!(await committed(db, record))) {
        skip('never committed')
        continue
      }
      const left = await db.transaction(async (tx) => {
        if (kind === 'merge' && !(await stillMerged(tx, keep, drop)))
          return null
        const out: Left[] = []
        for (const op of [...ops].reverse()) out.push(...(await revert(tx, op)))
        return out
      })
      if (left === null) skip('the merge is not in the database')
      else {
        report.undone++
        report.left.push(...left.map((l) => ({ ...l, keep })))
      }
    } catch (error) {
      skip(error instanceof Error ? error.message : 'failed')
    }
  }
  return report
}
