/** `images:authors` and its check: a person's X profile picture. */
import type { db as Database } from '../../db.js'
import * as memory from '../../images/authors/memory.js'
import type { Profile, Profiles } from '../../images/authors/profile.js'
import * as store from '../../images/authors/store.js'
import type { Step } from '../types.js'
import { checkPicture } from './authorCheck.js'

/** The backlog of about 15,000 spreads over five days. */
const DAILY_REQUESTS = 3_000

export interface AuthorOptions {
  now?: () => number
  dailyCap?: number
}

/** `null` when today's requests are spent. */
export type Ask = (handle: string) => Promise<Profile | null>

export const authorSteps = (
  db: typeof Database,
  profiles: Profiles,
  { now = Date.now, dailyCap = DAILY_REQUESTS }: AuthorOptions = {}
): Step[] => {
  const today = () => new Date(now()).toISOString().slice(0, 10)
  let refused = false
  let handles: Promise<Map<number, string>> | undefined
  const own = () => (handles ??= store.ownHandles(db))
  const stop = () => {
    if (refused) throw new Error('FxEmbed refused the requests; run stopped')
  }
  const ask: Ask = async (handle) => {
    stop()
    if (!(await memory.takeRequest(db, today(), dailyCap))) return null
    const profile = await profiles.resolve(handle)
    refused = profile.kind === 'blocked'
    stop()
    return profile
  }

  const fill: Step = {
    name: 'images:authors',
    // Only those still without one stay candidates: a miss comes back soon.
    intervalDays: 3,
    batch: 50,
    candidates: () => store.pictureless(db),
    async run(ids) {
      stop()
      const found = await own()
      const failed: number[] = []
      const again: number[] = []
      let filled = 0
      for (const id of ids) {
        const handle = found.get(id)
        if (!handle) continue
        const profile = await ask(handle)
        if (!profile) again.push(id)
        else if (profile.kind === 'error') failed.push(id)
        else if (profile.kind === 'picture') {
          const { undo } = await memory.readMemory(db, id)
          // A URL already found dead is not put back.
          if (undo?.some((u) => u.src === profile.url)) continue
          filled += await store.addPicture(db, id, profile.url)
        }
      }
      return { filled, failed, again }
    },
  }

  const check: Step = {
    name: memory.CHECK_STEP,
    intervalDays: 30,
    batch: 50,
    candidates: async () => [
      ...new Set((await store.linkedPictures(db)).map((r) => r.staffId)),
    ],
    async run(ids) {
      const failed: number[] = []
      const again: number[] = []
      let filled = 0
      for (const row of await store.linkedPictures(db, ids)) {
        const out = await checkPicture(row, {
          db,
          probe: (url) => profiles.probe(url),
          ask,
          handle: async (id) => (await own()).get(id),
          day: today(),
        })
        if (out === 'replaced') filled++
        if (out === 'failed') failed.push(row.staffId)
        if (out === 'again') again.push(row.staffId)
      }
      return { filled, failed, again }
    },
  }

  return [check, fill]
}
