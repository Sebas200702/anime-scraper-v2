/**
 * FxEmbed often answers 404 on a cold first request and clears soon after, so
 * a miss is asked again in the same run before it counts.
 */
import type { Profile } from '../../images/authors/profile.js'

/** First pass and up to two more. */
const PASSES = 3
export const PASS_GAP_MS = 5 * 60_000

/** `null` when today's requests are spent. */
export type Ask = (handle: string) => Promise<Profile | null>

export interface Clock {
  now: () => number
  wait: (ms: number) => Promise<unknown>
  /** Nothing is asked, or waited for, past it. */
  deadline?: number
}

/**
 * Calls `settle` once per item: its answer, `miss` only after every pass
 * missed, and `null` when the cap or the deadline left it unfinished.
 */
export const askInPasses = async <T extends { handle: string }>(
  items: T[],
  ask: Ask,
  { now, wait, deadline = Number.POSITIVE_INFINITY }: Clock,
  settle: (item: T, profile: Profile | null) => Promise<void>
) => {
  let open = items.map((item) => ({ item, at: 0 }))
  for (let pass = 1; open.length; pass++) {
    const missed: typeof open = []
    for (const { item, at } of open) {
      const due = pass === 1 ? now() : Math.max(now(), at + PASS_GAP_MS)
      if (due >= deadline) {
        await settle(item, null)
        continue
      }
      if (due > now()) await wait(due - now())
      const profile = await ask(item.handle)
      if (profile?.kind === 'miss' && pass < PASSES)
        missed.push({ item, at: now() })
      else await settle(item, profile)
    }
    open = missed
  }
}
