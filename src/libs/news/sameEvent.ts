/** Do two headlines with an event tell the same about the same work? */
import type { NewsEvent } from '../../types/news.js'
import type { Signal } from './group.js'
import { norm, tokens } from './titles.js'

/** Parts of one news: a trailer brings date, cast and song. */
const SOFT = new Set<NewsEvent>([
  'premiere',
  'trailer',
  'cast',
  'staff',
  'music',
])

/** "Chou" and "Cho" romanize one sound. */
const words = (name: string) =>
  new Set(
    tokens(name.toLowerCase())
      .filter((t) => t !== 'the')
      .map((t) => t.replace(/ou|oo/g, 'o').replace(/uu/g, 'u'))
  )

/** "Gundam RG X" inside "Mobile Suit Gundam RG X". */
const contains = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)]
  const [small, big] = x.size < y.size ? [x, y] : [y, x]
  return small.size >= 2 && [...small].every((t) => big.has(t))
}

const same = (a: string, b: string) =>
  [...words(a)].sort().join() === [...words(b)].sort().join()

const sameWork = (a: Signal, b: Signal) =>
  a.entities.some((e) => b.entities.includes(e)) ||
  (a.works ?? []).some((w) =>
    (b.works ?? []).some((v) => w === v || same(w, v) || contains(w, v))
  )

const volume = (title: string) => /\bvolume (\d+)\b/.exec(norm(title))?.[1]

export const sameEvent = (a: Signal, b: Signal): boolean => {
  if (a.season && b.season && a.season !== b.season) return false
  const [x, y] = [volume(a.title), volume(b.title)]
  if (x && y && x !== y) return false
  if (!sameWork(a, b)) return false
  const [first, other] = [a.events![0]!, b.events![0]!]
  if (first === other) return true
  return (
    SOFT.has(first) &&
    SOFT.has(other) &&
    a.events!.some((e) => b.events!.includes(e))
  )
}
