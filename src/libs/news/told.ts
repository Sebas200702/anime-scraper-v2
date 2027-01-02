/**
 * Did a stored signal already tell this news? A wrong yes loses the news, so
 * it asks more than joining two open items does.
 */
import { type Signal, judge } from './group.js'
import { SOFT } from './sameEvent.js'
import { norm } from './titles.js'

/** A second trailer or more cast after this is a follow-up. */
const SOFT_MS = 24 * 3_600_000

const isSoft = ({ events }: Signal) => !!events?.[0] && SOFT.has(events[0])

/** @param apartMs - Time between the two publications, either way round */
export const isTold = (a: Signal, b: Signal, apartMs: number): boolean => {
  const { score, isDecided } = judge(a, b)
  if (score <= 0 || !(isDecided || norm(a.title) === norm(b.title)))
    return false
  return Math.abs(apartMs) <= SOFT_MS || !(isSoft(a) || isSoft(b))
}
