/**
 * FxEmbed often answers 404 on a cold first request and clears soon after, so
 * a miss is asked again in the same run before it counts.
 */
import type { Profile } from '../../images/authors/profile.js'

/** First pass and up to two more; a draining run goes further. */
const PASSES = 3
const MAX_DRAIN_PASSES = 20
/** A pass of a draining run that finds less than this share is the last. */
const MIN_YIELD = 0.02
export const PASS_GAP_MS = 5 * 60_000

/** `null` when today's requests are spent. */
export type Ask = (handle: string) => Promise<Profile | null>

export interface Clock {
  now: () => number
  wait: (ms: number) => Promise<unknown>
  /** Nothing is asked, or waited for, past it. */
  deadline?: number
  /** Requests in flight at once. */
  parallel?: number
  /** Passes go on while they still find pictures. */
  drain?: boolean
  passes?: number
  /** A pass that finds this share or less is the last. */
  minYield?: number
  gapMs?: number
  onPass?: (pass: number, asked: number, found: number) => void
}

/**
 * Calls `settle` once per item: its answer, `miss` only after every pass
 * missed, and `null` when the cap or the deadline left it unfinished.
 */
export const askInPasses = async <T extends { handle: string }>(
  items: T[],
  ask: Ask,
  {
    now,
    wait,
    deadline = Number.POSITIVE_INFINITY,
    parallel = 1,
    drain = false,
    passes = drain ? MAX_DRAIN_PASSES : PASSES,
    minYield,
    gapMs = PASS_GAP_MS,
    onPass,
  }: Clock,
  settle: (item: T, profile: Profile | null) => Promise<unknown>
) => {
  let open = items.map((item) => ({ item, at: 0 }))
  for (let pass = 1; open.length; pass++) {
    const missed: typeof open = []
    let next = 0
    let found = 0
    const worker = async () => {
      while (next < open.length) {
        const { item, at } = open[next++]!
        const due = pass === 1 ? now() : Math.max(now(), at + gapMs)
        if (due >= deadline) {
          await settle(item, null)
          continue
        }
        if (due > now()) await wait(due - now())
        const profile = await ask(item.handle)
        if (profile?.kind === 'miss') missed.push({ item, at: now() })
        else {
          if (profile?.kind === 'picture') found++
          await settle(item, profile)
        }
      }
    }
    // All end before an error leaves: none may write after the run closed.
    const ends = await Promise.allSettled(
      Array.from({ length: parallel }, worker)
    )
    const failure = ends.find((end) => end.status === 'rejected')
    if (failure) throw failure.reason
    onPass?.(pass, open.length, found)

    const spent =
      minYield !== undefined
        ? found <= open.length * minYield
        : drain && pass >= PASSES && found < open.length * MIN_YIELD
    const last = pass >= passes || spent
    if (last) {
      for (const { item } of missed) await settle(item, { kind: 'miss' })
      return
    }
    open = missed
  }
}
