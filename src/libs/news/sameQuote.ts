/** What two headlines quote: the same work or episode, or another one? */
import { norm, tokens } from './titles.js'
import { quotedIn } from './work.js'

/** Equal, or one is the other plus a subtitle after a colon. */
const sameTitle = (a: string, b: string) => {
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  const head = long.includes(':') ? long.slice(0, long.indexOf(':')) : long
  return (
    tokens(short).length > 0 &&
    [long, head].some((t) => norm(t) === norm(short))
  )
}

const without = (title: string, quoted: string[]) =>
  quoted.reduce((rest, q) => rest.split(q).join(' '), title)

export interface Quotes {
  /** Both quote a series, and each one another title of its own. */
  clash: boolean
  /** The headlines outside the matching titles; null if none matches. */
  rest: [string, string] | null
}

export const compareQuotes = (a: string, b: string): Quotes => {
  const [x, y] = [quotedIn(a), quotedIn(b)]
  const mx = x.filter((q) => y.some((r) => sameTitle(q, r)))
  const my = y.filter((r) => x.some((q) => sameTitle(q, r)))
  const [ox, oy] = [x.length - mx.length, y.length - my.length]
  // The side that quotes less must have all of it in the other.
  const isAlike = mx.length > 0 && (ox === 0 || oy === 0)
  return {
    clash: mx.length > 0 && ox > 0 && oy > 0,
    rest: isAlike ? [without(a, mx), without(b, my)] : null,
  }
}
