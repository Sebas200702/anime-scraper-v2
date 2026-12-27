/**
 * MusicBrainz web service: one request at a time, at least a second apart,
 * 503/429 waited out, every answer cached on disk (so a run can be resumed).
 */
import { createHash } from 'node:crypto'
import { type HttpGet, sleep } from '../images/music/http.js'
import type { JsonStore } from '../images/music/state.js'
import { allowedOnly } from './allowed.js'

export class MusicBrainzRefusedError extends Error {
  constructor(status: number) {
    super(`MusicBrainz refused the request (HTTP ${status}); stopping`)
    this.name = 'MusicBrainzRefusedError'
  }
}

export interface ClientOptions {
  http: HttpGet
  store: JsonStore
  gapMs?: number
  maxAttempts?: number
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

const BUSY = new Set([408, 429, 500, 502, 503, 504])

export const createBrainzClient = ({
  http,
  store,
  gapMs = 1_100,
  // Search is shed under global load (503, Retry-After 1) in long streaks.
  maxAttempts = 120,
  wait = sleep,
  now = Date.now,
}: ClientOptions) => {
  const stats = { network: 0, cached: 0, retries: 0 }
  let last = Number.NEGATIVE_INFINITY
  let queue: Promise<unknown> = Promise.resolve()

  const attempt = async (url: string) => {
    const since = now() - last
    if (since < gapMs) await wait(gapMs - since)
    stats.network++
    try {
      return await http(url, { headers: { accept: 'application/json' } })
    } finally {
      // The gap runs from the end of one request to the start of the next.
      last = now()
    }
  }

  const fetchJson = async <T>(url: string): Promise<T> => {
    const key = `r-${createHash('sha1').update(url).digest('hex')}`
    const hit = await store.get<{ url: string; body: T }>(key)
    if (hit) {
      stats.cached++
      return allowedOnly(hit.body) as T
    }
    for (let tries = 1; ; tries++) {
      let status = 0
      let retryAfter = 0
      try {
        const res = await attempt(url)
        if (res.status === 200) {
          const body = allowedOnly(JSON.parse(res.text)) as T
          await store.set(key, { url, body })
          return body
        }
        status = res.status
        retryAfter = Number(res.headers.get('retry-after')) || 0
      } catch (error) {
        if (tries >= maxAttempts) throw error
      }
      if (status && !BUSY.has(status)) throw new MusicBrainzRefusedError(status)
      if (tries >= maxAttempts) throw new MusicBrainzRefusedError(status)
      stats.retries++
      // Retry-After as said (search is shed with 1 s); backoff without it.
      await wait(
        retryAfter > 0
          ? retryAfter * 1_000
          : Math.min(30_000, 2_000 * 2 ** Math.min(tries - 1, 4))
      )
    }
  }

  const get = <T>(url: string): Promise<T> => {
    const run = queue.then(() => fetchJson<T>(url))
    queue = run.catch(() => {})
    return run
  }

  return { get, stats }
}

export type BrainzClient = ReturnType<typeof createBrainzClient>
