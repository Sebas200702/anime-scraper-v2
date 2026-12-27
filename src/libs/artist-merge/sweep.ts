/**
 * Credits left on hidden rows: an ingest that resolved a losing id before the
 * merge committed writes there. They move to the artist kept in its place.
 */
import { sql } from 'drizzle-orm'
import type { Ident } from '../../types/artistMerge.js'
import { journaled } from './apply.js'
import type { Journal } from './journal.js'
import { moveCredits } from './move.js'
import { type MergeDb, type Tx, createRecorder, rowsOf } from './ops.js'

interface Hidden {
  keep: number
  drop: number
}

export const findHidden = async (tx: Tx): Promise<Hidden[]> => {
  const { rows } = await tx.execute(sql`
    SELECT a.merged_into AS keep, a.id AS drop FROM artist a
    WHERE a.merged_into IS NOT NULL
      AND EXISTS (SELECT 1 FROM music_artist m WHERE m.artist_id = a.id)
    ORDER BY 1, 2`)
  return rows as unknown as Hidden[]
}

const lock = async (tx: Tx, id: number) => {
  const [row] = await rowsOf(tx, 'artist', 'id', id)
  return row as
    | { name: string; mal_id: number | null; merged_into: number | null }
    | undefined
}

export const sweep = async (db: MergeDb, journal: Journal): Promise<number> => {
  let moved = 0
  for (const { keep, drop } of await findHidden(db)) {
    const ident = (id: number): Ident => ({ id, name: '', malId: null })
    const done = await journaled(
      db,
      journal,
      { kind: 'sweep', keep: ident(keep), drop: [ident(drop)] },
      async (tx, ops) => {
        const winner = await lock(tx, keep)
        const loser = await lock(tx, drop)
        if (winner?.merged_into !== null || loser?.merged_into !== keep) return
        await moveCredits(tx, createRecorder(tx, ops), keep, drop)
      }
    )
    if (done) moved++
  }
  return moved
}
