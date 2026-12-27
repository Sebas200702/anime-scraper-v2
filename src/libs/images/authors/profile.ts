/**
 * The two requests of the author pictures: FxEmbed's documented profile API
 * and a HEAD of a stored picture. Nothing ever goes to x.com.
 */
import { politeFetch } from '../polite.js'
import { pictureUrl } from './handle.js'

const API = 'https://api.fxtwitter.com/2/profile/'
const HEADERS = { 'User-Agent': 'anime-catalogue-enrich/1.0' }
/** Two requests a second, far under FxEmbed's 1,000 a minute. */
const GAP_MS = 500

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

export interface ProfileDeps {
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  wait?: (ms: number) => Promise<unknown>
  now?: () => number
}

export const createProfiles = ({
  fetch: request = (url, init) => politeFetch(url, init),
  wait = Bun.sleep,
  now = Date.now,
}: ProfileDeps = {}) => {
  let free = 0
  const paced = async (url: string, init?: RequestInit) => {
    const left = free - now()
    if (left > 0) await wait(left)
    free = now() + GAP_MS
    return request(url, { ...init, headers: HEADERS })
  }

  return {
    async resolve(handle: string): Promise<Profile> {
      try {
        const res = await paced(API + encodeURIComponent(handle))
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

    async probe(url: string): Promise<Probe> {
      try {
        const { status } = await paced(url, {
          method: 'HEAD',
          redirect: 'manual',
        })
        if (status === 404 || status === 410) return 'gone'
        return status === 200 ? 'ok' : 'unknown'
      } catch {
        return 'unknown'
      }
    },
  }
}

export type Profiles = ReturnType<typeof createProfiles>
