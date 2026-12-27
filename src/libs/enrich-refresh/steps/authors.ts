/** `images:authors` and its check: a person's X profile picture. */
import type { db as Database } from '../../db.js'
import * as memory from '../../images/authors/memory.js'
import type { Profiles } from '../../images/authors/profile.js'
import * as store from '../../images/authors/store.js'
import type { Step } from '../types.js'
import { checkStep } from './authorCheck.js'
import { type Ask, askInPasses } from './authorPasses.js'

/** The backlog of about 15,000 spreads over several days; retries count. */
const DAILY_REQUESTS = 3_000

export interface AuthorOptions {
  now?: () => number
  wait?: (ms: number) => Promise<unknown>
  dailyCap?: number
  /** Requests in flight at once. */
  parallel?: number
  /** Passes over the whole backlog until they stop finding pictures. */
  drain?: boolean
  log?: (line: string) => void
}

export const authorSteps = (
  db: typeof Database,
  profiles: Profiles,
  {
    now = Date.now,
    wait = Bun.sleep,
    dailyCap = DAILY_REQUESTS,
    parallel = 1,
    drain = false,
    log = console.log,
  }: AuthorOptions = {}
): Step[] => {
  const today = () => new Date(now()).toISOString().slice(0, 10)
  let refused = false
  /** The deadline of the batch being run. */
  let until = Number.POSITIVE_INFINITY
  const inTime = (afterMs: number) => now() + afterMs < until
  const take = () => memory.takeRequest(db, today(), dailyCap)
  let handles: Promise<Map<number, string>> | undefined
  const own = () => (handles ??= store.ownHandles(db))
  const stop = () => {
    if (refused) throw new Error('FxEmbed refused the requests; run stopped')
  }
  const ask: Ask = async (handle) => {
    stop()
    if (!(await take())) return null
    const profile = await profiles.resolve(
      handle,
      async (afterMs) => !refused && inTime(afterMs) && (await take())
    )
    // Sticks: answers still in flight must not clear it.
    refused ||= profile.kind === 'blocked'
    stop()
    return profile
  }

  const fill: Step = {
    name: 'images:authors',
    // Only those without one stay candidates; a first miss comes back sooner.
    intervalDays: 30,
    soonDays: 3,
    // A draining run takes the backlog whole: its passes are over all of it.
    batch: drain ? Number.MAX_SAFE_INTEGER : 1_000,
    candidates: () => store.pictureless(db),
    async run(ids, deadline = Number.POSITIVE_INFINITY) {
      until = deadline
      stop()
      const found = await own()
      const failed: number[] = []
      const again: number[] = []
      const soon: number[] = []
      let filled = 0
      const open = ids.flatMap((id) => {
        const handle = found.get(id)
        return handle ? [{ id, handle }] : []
      })
      await askInPasses(
        open,
        ask,
        {
          now,
          wait,
          deadline,
          parallel,
          drain,
          onPass: (pass, asked, found) =>
            log(`images:authors pass ${pass}: asked ${asked}, found ${found}`),
        },
        async ({ id }, profile) => {
          if (!profile) return void again.push(id)
          if (profile.kind === 'error') return void failed.push(id)
          if (profile.kind === 'miss') {
            const seen = await memory.readMemory(db, id, fill.name)
            if (seen.missed) return
            await memory.writeMemory(db, id, { missed: today() }, fill.name)
            return void soon.push(id)
          }
          if (profile.kind !== 'picture') return
          const { undo } = await memory.readMemory(db, id)
          // A URL already found dead is not put back.
          if (undo?.some((u) => u.src === profile.url)) return
          filled += await store.addPicture(db, id, profile.url)
        }
      )
      return { filled, failed, again, soon }
    },
  }

  const check = checkStep({
    db,
    probe: (url) => profiles.probe(url, async (ms) => inTime(ms)),
    ask,
    deadlineIs: (deadline) => {
      until = deadline
    },
    handle: async (id) => (await own()).get(id),
    clock: { now, wait, parallel },
  })

  return [check, fill]
}
