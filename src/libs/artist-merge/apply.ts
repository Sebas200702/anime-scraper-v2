/**
 * One transaction per group: lock, check the rows are still the planned ones,
 * change and journal it.
 */
import { sql } from 'drizzle-orm'
import type { Ident, Op, Plan, UndoEntry } from '../../types/artistMerge.js'
import type { Journal } from './journal.js'
import { assertKnownReferences, mergeArtist } from './move.js'
import { type MergeDb, type Tx, createRecorder, rowsOf } from './ops.js'
import type { Checks } from './recheck.js'

export interface ApplyReport {
  merged: number
  rows: number
  collabs: number
  members: number
  unlinked: number
  skipped: { keep: number; reason: string }[]
}

/** Why the rows are not the planned ones; null when they are. */
export const lockRows = async (
  tx: Tx,
  rows: Ident[]
): Promise<string | null> => {
  for (const want of [...rows].sort((a, b) => a.id - b.id)) {
    const [row] = await rowsOf(tx, 'artist', 'id', want.id)
    if (!row) return `${want.id} is missing`
    if (row.name !== want.name || (row.mal_id ?? null) !== want.malId)
      return `${want.id} changed`
    if (row.merged_into !== null) return `${want.id} is already merged`
  }
  return null
}

/** One entry in one transaction, journaled around its commit. */
export const journaled = async (
  db: MergeDb,
  journal: Journal,
  head: Omit<UndoEntry, 'ops'>,
  change: (tx: Tx, ops: Op[]) => Promise<void>,
  onIntent?: () => Promise<void>
): Promise<boolean> => {
  const id = await db.transaction(async (tx) => {
    const ops: Op[] = []
    await change(tx, ops)
    if (ops.length === 0) return null
    const { rows } = await tx.execute(
      sql`SELECT pg_current_xact_id()::text AS xid`
    )
    const { xid } = rows[0] as { xid: string }
    const written = await journal.intent({ ...head, ops }, xid)
    await onIntent?.()
    return written
  })
  if (id === null) return false
  await journal.done(id)
  return true
}

export const applyPlan = async (
  db: MergeDb,
  plan: Plan,
  journal: Journal,
  checks: Checks,
  onIntent?: () => Promise<void>
): Promise<ApplyReport> => {
  await assertKnownReferences(db)
  const report: ApplyReport = {
    merged: 0,
    rows: 0,
    collabs: 0,
    members: 0,
    unlinked: 0,
    skipped: [],
  }
  const run = (
    kind: UndoEntry['kind'],
    keep: Ident,
    drop: Ident[],
    change: (tx: Tx, ops: Op[]) => Promise<void>,
    holds: (tx: Tx) => Promise<boolean>
  ) =>
    journaled(
      db,
      journal,
      { kind, keep, drop },
      async (tx, ops) => {
        const reason =
          (await lockRows(tx, [keep, ...drop])) ??
          ((await holds(tx)) ? null : 'the evidence changed')
        if (reason) report.skipped.push({ keep: keep.id, reason })
        else await change(tx, ops)
      },
      onIntent
    )

  for (const group of plan.merges) {
    const done = await run(
      'merge',
      group.keep,
      group.drop,
      async (tx, ops) => {
        const log = createRecorder(tx, ops)
        for (const row of group.drop)
          await mergeArtist(tx, log, group.keep.id, row.id)
      },
      (tx) => checks.merge(tx, group)
    )
    if (done) {
      report.merged++
      report.rows += group.drop.length
    }
  }

  // A credit row stays visible: its name is how later songs find it.
  for (const collab of plan.collabs) {
    const { row, parts } = collab
    const done = await run(
      'collab',
      row,
      parts,
      async (tx, ops) => {
        const log = createRecorder(tx, ops)
        const songs = await rowsOf(tx, 'music_artist', 'artist_id', row.id)
        for (const part of parts) {
          const { rows } = await tx.execute(
            sql`SELECT music_id FROM music_artist WHERE artist_id = ${part.id}`
          )
          const held = new Set(
            rows.map((r) => (r as { music_id: number }).music_id)
          )
          for (const song of songs)
            if (!held.has(song.music_id as number))
              await log.insert('music_artist', { ...song, artist_id: part.id })
        }
      },
      (tx) => checks.collab(tx, collab)
    )
    if (done) report.collabs++
  }

  for (const { group, member, source } of plan.members) {
    const done = await run(
      'member',
      group,
      [member],
      async (tx, ops) => {
        const held = await rowsOf(tx, 'artist_member', 'group_id', group.id)
        if (held.some((r) => r.member_id === member.id)) return
        await createRecorder(tx, ops).insert('artist_member', {
          group_id: group.id,
          member_id: member.id,
          source,
        })
      },
      (tx) => checks.member(tx, group, member)
    )
    if (done) report.members++
  }
  for (const { group, member } of plan.unlinks ?? []) {
    const done = await run(
      'unlink',
      group,
      [member],
      async (tx, ops) => {
        const held = await rowsOf(tx, 'artist_member', 'group_id', group.id)
        const wrong = held.find((r) => r.member_id === member.id)
        if (wrong) await createRecorder(tx, ops).delete('artist_member', wrong)
      },
      (tx) => checks.unlink(tx, group, member)
    )
    if (done) report.unlinked++
  }
  return report
}
