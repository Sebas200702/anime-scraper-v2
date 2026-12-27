/**
 * One stored picture. Only its own URL being gone, on two different days,
 * changes anything; a FxEmbed 404 then needs a second day too.
 */
import type { db as Database } from '../../db.js'
import { readMemory, writeMemory } from '../../images/authors/memory.js'
import type { Probe } from '../../images/authors/profile.js'
import * as store from '../../images/authors/store.js'
import type { Ask } from './authors.js'

export interface CheckDeps {
  db: typeof Database
  probe: (url: string) => Promise<Probe>
  ask: Ask
  /** Undefined once the handle is no longer the person's alone. */
  handle: (staffId: number) => Promise<string | undefined>
  day: string
}

export type Checked = 'kept' | 'replaced' | 'retired' | 'again' | 'failed'

export const checkPicture = async (
  row: store.Linked,
  { db, probe, ask, handle, day }: CheckDeps
): Promise<Checked> => {
  const state = await probe(row.src)
  if (state === 'unknown') return 'failed'
  const seen = await readMemory(db, row.staffId)
  const { gone, missed, undo = [] } = seen
  if (state === 'ok') {
    if (gone || missed) await writeMemory(db, row.staffId, { undo })
    return 'kept'
  }
  if (!gone) {
    await writeMemory(db, row.staffId, { gone: day, undo })
    return 'again'
  }
  if (gone === day) return 'again'

  const name = await handle(row.staffId)
  const profile = name ? await ask(name) : { kind: 'none' as const }
  if (!profile) return 'again'
  if (profile.kind === 'error') return 'failed'
  if (profile.kind === 'miss' && (!missed || missed === day)) {
    await writeMemory(db, row.staffId, { gone, missed: day, undo })
    return 'again'
  }
  const next =
    profile.kind === 'picture' && profile.url !== row.src
      ? profile.url
      : undefined
  // The undo is written before the row changes.
  await writeMemory(db, row.staffId, {
    undo: [...undo, { src: row.src, day, to: next }],
  })
  if (next) await store.replacePicture(db, row, next)
  else await store.retirePicture(db, row)
  return next ? 'replaced' : 'retired'
}
