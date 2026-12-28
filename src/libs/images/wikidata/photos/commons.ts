/**
 * The Commons API: form posts, generic User-Agent, `maxlag`, and a 429 or 503
 * waited out as `Retry-After` asks.
 */
import { politeFetch } from '../../polite.js'
import { DeferredError } from '../deferred.js'
import type { CommonsPost } from './find.js'

const API = 'https://commons.wikimedia.org/w/api.php'
const GAP_MS = 1_000
const LAG_TRIES = 5

export const createCommonsPost =
  (
    wait: (ms: number) => Promise<unknown> = Bun.sleep,
    deadline: () => number = () => Number.POSITIVE_INFINITY
  ): CommonsPost =>
  async (params) => {
    const fits = (ms: number) => Date.now() + ms < deadline()
    for (let tries = 1; ; tries++) {
      await wait(GAP_MS)
      const res = await politeFetch(
        API,
        {
          method: 'POST',
          headers: {
            'User-Agent': 'anime-image-backfill/1.0',
            Accept: 'application/json',
          },
          body: new URLSearchParams({
            format: 'json',
            formatversion: '2',
            maxlag: '5',
            ...params,
          }),
        },
        wait,
        undefined,
        async (after) => fits(after)
      )
      // Still refused: the wait it asks for does not fit.
      if (res.status === 429 || res.status === 503) throw new DeferredError()
      if (!res.ok) throw new Error(`Commons answered ${res.status}`)
      const body = (await res.json()) as { error?: { code?: string } }
      if (!body.error) return body
      if (body.error.code !== 'maxlag' || tries >= LAG_TRIES)
        throw new Error(`Commons error ${body.error.code}`)
      if (!fits(5_000 * tries)) throw new DeferredError()
      await wait(5_000 * tries)
    }
  }
