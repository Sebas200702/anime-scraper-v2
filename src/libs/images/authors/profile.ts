/**
 * The two requests of the author pictures: FxEmbed's documented profile API
 * and a HEAD of a stored picture. Nothing ever goes to x.com.
 */
import { politeFetch } from '../polite.js'
import { pictureUrl } from './handle.js'

const API = 'https://api.fxtwitter.com/2/profile/'
const HEADERS = { 'User-Agent': 'anime-catalogue-enrich/1.0' }
/** Requests a second, far under FxEmbed's 1,000 a minute. */
export const DEFAULT_RATE = 2
export const MAX_RATE = 8

export type Profile =
  | { kind: 'picture'; url: string }
  /** The account answered and has no usable picture. */
  | { kind: 'none' }
  /** 404: unreliable, asked again on a later day. */
  | { kind: 'miss' }
  | { kind: 'error' }
  /** Refused: no more requests in this run. */
  | { kind: 'blocked' }

export type Probe = 'ok' | 'gone' | 'unknown'

/** Whether a refused request may be tried again after `afterMs`. */
export type Retry = (afterMs: number) => Promise<boolean>

export interface ProfileDeps {
  fetch?: (url: string, init?: RequestInit, retry?: Retry) => Promise<Response>
  wait?: (ms: number) => Promise<unknown>
  now?: () => number
  rate?: number
}

export const createProfiles = ({
  fetch: send,
  wait = Bun.sleep,
  now = Date.now,
  rate = DEFAULT_RATE,
}: ProfileDeps = {}) => {
  let free = 0
  let gap = 1_000 / rate
  /** A 429 or `Retry-After`: everything pauses and slows to the default. */
  const backOff = (ms: number) => {
    gap = Math.max(gap, 1_000 / DEFAULT_RATE)
    free = Math.max(free, now() + ms)
    return wait(ms)
  }
  const request =
    send ??
    ((url: string, init?: RequestInit, retry?: Retry) =>
      politeFetch(url, init, backOff, undefined, retry))
  const paced = async (url: string, init?: RequestInit, retry?: Retry) => {
    // The slot is taken before waiting: requests in flight do not share one.
    const at = Math.max(now(), free)
    free = at + gap
    if (at > now()) await wait(at - now())
    return request(url, { ...init, headers: HEADERS }, retry)
  }

  return {
    async resolve(handle: string, retry?: Retry): Promise<Profile> {
      try {
        const api = API + encodeURIComponent(handle)
        const res = await paced(api, undefined, retry)
        if (res.status === 404) return { kind: 'miss' }
        if (res.status === 403 || res.status === 429) return { kind: 'blocked' }
        if (!res.ok) return { kind: 'error' }
        const body = (await res.json()) as { user?: { avatar_url?: unknown } }
        if (!body.user) return { kind: 'error' }
        const url = pictureUrl(body.user.avatar_url)
        return url ? { kind: 'picture', url } : { kind: 'none' }
      } catch {
        return { kind: 'error' }
      }
    },

    async probe(url: string, retry?: Retry): Promise<Probe> {
      try {
        const { status } = await paced(
          url,
          { method: 'HEAD', redirect: 'manual' },
          retry
        )
        if (status === 404 || status === 410) return 'gone'
        return status === 200 ? 'ok' : 'unknown'
      } catch {
        return 'unknown'
      }
    },
  }
}

export type Profiles = ReturnType<typeof createProfiles>
