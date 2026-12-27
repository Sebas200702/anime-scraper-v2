/**
 * `images:authors:check`. Only a picture's own URL being gone on two different
 * days can change it; retiring it also needs the account to answer without a
 * picture, or to be missing on two different days.
 */
import type { db as Database } from '../../db.js'
import {
  CHECK_STEP,
  readMemory,
  writeMemory,
} from '../../images/authors/memory.js'
import type { Probe, Profile } from '../../images/authors/profile.js'
import * as store from '../../images/authors/store.js'
import type { Step } from '../types.js'
import { type Ask, type Clock, askInPasses } from './authorPasses.js'

export interface CheckDeps {
  db: typeof Database
  probe: (url: string) => Promise<Probe>
  ask: Ask
  /** Undefined once the handle is no longer the person's alone. */
  handle: (staffId: number) => Promise<string | undefined>
  clock: Omit<Clock, 'deadline'>
  deadlineIs: (deadline: number) => void
}

/** Two sightings count as two days only this far apart. */
const APART_MS = 20 * 3_600_000

/** `soon` asks again in days, `again` on the next run. */
type Verdict = 'kept' | 'replaced' | 'retired' | 'again' | 'soon' | 'failed'

export const checkStep = ({
  db,
  probe,
  ask,
  handle,
  clock,
  deadlineIs,
}: CheckDeps): Step => {
  const stamp = () => new Date(clock.now()).toISOString()
  const recent = (at: string) => clock.now() - Date.parse(at) < APART_MS

  /** The picture's own URL; `ask` when the account has to be asked. */
  const look = async (row: store.Linked): Promise<Verdict | 'ask'> => {
    const state = await probe(row.src)
    if (state === 'unknown') return 'failed'
    const { gone, missed, undo } = await readMemory(db, row.staffId)
    if (state === 'ok') {
      if (gone || missed) await writeMemory(db, row.staffId, { undo })
      return 'kept'
    }
    if (!gone) await writeMemory(db, row.staffId, { gone: stamp(), undo })
    return !gone || recent(gone) ? 'again' : 'ask'
  }

  const decide = async (
    row: store.Linked,
    profile: Profile | null
  ): Promise<Verdict> => {
    if (!profile) return 'again'
    if (profile.kind === 'error') return 'failed'
    const at = stamp()
    const { gone, missed, undo = [] } = await readMemory(db, row.staffId)
    if (profile.kind === 'miss' && (!missed || recent(missed))) {
      await writeMemory(db, row.staffId, { gone, missed: missed ?? at, undo })
      return 'soon'
    }
    const next = profile.kind === 'picture' ? profile.url : undefined
    // The account still shows the dead URL: not an answer without a picture.
    if (next === row.src) {
      await writeMemory(db, row.staffId, { gone, undo })
      return 'kept'
    }
    // The undo is written before the row changes.
    await writeMemory(db, row.staffId, {
      undo: [...undo, { src: row.src, day: at, to: next }],
    })
    if (next) await store.replacePicture(db, row, next)
    else await store.retirePicture(db, row)
    return next ? 'replaced' : 'retired'
  }

  return {
    name: CHECK_STEP,
    intervalDays: 30,
    soonDays: 3,
    batch: 1_000,
    candidates: async () => [
      ...new Set((await store.linkedPictures(db)).map((r) => r.staffId)),
    ],
    async run(ids, deadline = Number.POSITIVE_INFINITY) {
      deadlineIs(deadline)
      const verdicts = new Map<number, Verdict>()
      const open: { row: store.Linked; handle: string }[] = []
      for (const row of await store.linkedPictures(db, ids)) {
        const seen = clock.now() >= deadline ? 'again' : await look(row)
        if (seen !== 'ask') verdicts.set(row.staffId, seen)
        else {
          const name = await handle(row.staffId)
          // Nobody to ask: no answer, so the picture stays.
          if (name) open.push({ row, handle: name })
          else verdicts.set(row.staffId, 'kept')
        }
      }
      await askInPasses(
        open,
        ask,
        { ...clock, deadline },
        async ({ row }, profile) => {
          verdicts.set(row.staffId, await decide(row, profile))
        }
      )
      const of = (verdict: Verdict) =>
        [...verdicts].filter(([, v]) => v === verdict).map(([id]) => id)
      return {
        filled: of('replaced').length,
        failed: of('failed'),
        again: of('again'),
        soon: of('soon'),
      }
    },
  }
}
