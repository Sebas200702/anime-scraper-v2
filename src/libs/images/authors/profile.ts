/**
 * The two requests of the author pictures: FxEmbed's documented profile API
 * and a HEAD of a stored picture. Nothing ever goes to x.com.
 */
import { parseRetryAfter } from '../../httpError.js'
import { politeFetch } from '../polite.js'
import { pictureUrl } from './handle.js'

const API = 'https://api.fxtwitter.com/2/profile/'
const HEADERS = { 'User-Agent': 'anime-catalogue-enrich/1.0' }
/** Requests a second, far under FxEmbed's 1,000 a minute. */
export const DEFAULT_RATE = 2
export const MAX_RATE = 8
/** A 429 is waited out at least this long. */
const REFUSAL_WAIT_MS = 10 * 60_000

export type Profile =
  | { kind: 'picture'; url: string }
  /** The account answered and has no usable picture. */
  | { kind: 'none' }
  /** 404: unreliable, asked again on a later day. */
  | { kind: 'miss' }
  | { kind: 'error' }
  /** Refused for good: no more requests in this run. */
  | { kind: 'blocked'; status?: number }

export type Probe = 'ok' | 'gone' | 'unknown'

/** Whether a refused request may be tried again after `afterMs`. */
export type Retry = (afterMs: number, status?: number) => Promise<boolean>

export interface ProfileDeps {
  fetch?: (url: string, init?: RequestInit, retry?: Retry) => Promise<Response>
  wait?: (ms: number) => Promise<unknown>
  now?: () => number
  rate?: number
  log?: (line: string) => void
}

const read = async (res: Response): Promise<Profile> => {
  if (res.status === 404) return { kind: 'miss' }
  if (!res.ok) return { kind: 'error' }
  const body = (await res.json()) as { user?: { avatar_url?: unknown } }
  if (!body.user) return { kind: 'error' }
  const url = pictureUrl(body.user.avatar_url)
  return url ? { kind: 'picture', url } : { kind: 'none' }
}

export const createProfiles = ({
  fetch: send,
  wait = Bun.sleep,
  now = Date.now,
  rate = DEFAULT_RATE,
  log = console.log,
}: ProfileDeps = {}) => {
  let free = 0
  let gap = 1_000 / rate
  let refusals = 0
  /** The status that ended the requests of this run. */
  let stopped: number | undefined
  /** No request before it: the wait a 429 asked for. */
  let held = 0
  /** A 503 with `Retry-After`: everything pauses and slows to the default. */
  const backOff = async (ms: number) => {
    gap = Math.max(gap, 1_000 / DEFAULT_RATE)
    free = Math.max(free, now() + ms)
    await wait(ms)
    // A refusal that came during the pause: the retry is not sent.
    if (stopped) throw new Error('refused')
  }
  const request =
    send ??
    ((url: string, init?: RequestInit, retry?: Retry) =>
      politeFetch(url, init, backOff, undefined, retry))
  /** `null`: the requests ended while this one waited for its slot. */
  const paced = async (
    url: string,
    init?: RequestInit,
    retry?: Retry,
    ended?: () => boolean
  ) => {
    for (;;) {
      // The slot is taken before waiting: requests in flight do not share one.
      const at = Math.max(now(), free)
      free = at + gap
      if (at > now()) await wait(at - now())
      if (ended?.()) return null
      // A slot taken before a 429 is taken again, after its pause.
      if (!ended || at >= held) break
    }
    return request(url, { ...init, headers: HEADERS }, retry)
  }
  /** FxEmbed's 429 is handled in `resolve`, never retried underneath. */
  const api = (url: string, retry?: Retry) =>
    paced(
      url,
      undefined,
      async (ms, status) =>
        status !== 429 && (retry ? retry(ms, status) : true),
      () => stopped !== undefined
    )

  return {
    async resolve(handle: string, retry?: Retry): Promise<Profile> {
      const url = API + encodeURIComponent(handle)
      try {
        for (;;) {
          if (stopped) return { kind: 'blocked', status: stopped }
          const res = await api(url, retry)
          if (!res) continue
          if (res.status !== 403 && res.status !== 429) return read(res)
          const after = res.headers.get('retry-after')
          log(
            `FxEmbed refusal: HTTP ${res.status}, Retry-After: ${after ?? 'none'}`
          )
          const ms = Math.max(
            parseRetryAfter(after, now()) ?? 0,
            REFUSAL_WAIT_MS
          )
          if (res.status === 429 && ++refusals === 1) {
            gap *= 2
            held = now() + ms
            free = Math.max(free, held)
            if (!retry || (await retry(ms, 429))) continue
          }
          stopped = res.status
        }
      } catch {
        return stopped
          ? { kind: 'blocked', status: stopped }
          : { kind: 'error' }
      }
    },

    async probe(url: string, retry?: Retry): Promise<Probe> {
      try {
        const res = await paced(
          url,
          { method: 'HEAD', redirect: 'manual' },
          retry
        )
        const status = res!.status
        if (status === 404 || status === 410) return 'gone'
        return status === 200 ? 'ok' : 'unknown'
      } catch {
        return 'unknown'
      }
    },
  }
}

export type Profiles = ReturnType<typeof createProfiles>
