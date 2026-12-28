import { createHash } from 'node:crypto'
import { DeferredError, MAX_RETRY_AFTER_MS } from './deferred.js'
import { type HttpGet, sleep } from './http.js'
import { SPARQL_ENDPOINT, type SparqlJson } from './sparql.js'
import type { JsonStore } from './state.js'

export class WikidataBanError extends Error {
  constructor(status: number) {
    super(`Wikidata refused the client (HTTP ${status}); stopping`)
    this.name = 'WikidataBanError'
  }
}

/** A query that still failed (timeout, 429, 5xx) after every retry. */
export class WikidataTransientError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WikidataTransientError'
  }
}

const TIMEOUT_PATTERN = /timed? ?out|timeout|aborted|ECONNRESET|socket/i

/** True for failures worth retrying or splitting (never a ban). */
export const isTransientError = (error: unknown): boolean =>
  error instanceof WikidataTransientError ||
  (error instanceof Error &&
    !(error instanceof WikidataBanError) &&
    (error.name === 'TimeoutError' ||
      error.name === 'AbortError' ||
      TIMEOUT_PATTERN.test(error.message)))

export interface SparqlClientOptions {
  http: HttpGet
  store: JsonStore
  /** Minimum gap between network queries (query.wikidata.org asks for courtesy). */
  gapMs?: number
  maxAttempts?: number
  wait?: (ms: number) => Promise<void>
  /**
   * A 200 without a `results.bindings` array (truncated, or a server timeout
   * trace appended) is a transient failure and is never cached.
   */
  requireBindings?: boolean
  /** Epoch ms no wait may reach. */
  deadline?: () => number
}

const parseAnswer = (text: string): SparqlJson | null => {
  try {
    const json = JSON.parse(text) as SparqlJson
    return Array.isArray(json?.results?.bindings) ? json : null
  } catch {
    return null
  }
}

const RETRYABLE = new Set([429, 500, 502, 503, 504])

/** Cached, serial SPARQL client with Retry-After / exponential backoff. */
export const createSparqlClient = ({
  http,
  store,
  gapMs = 1_000,
  maxAttempts = 3,
  wait = sleep,
  requireBindings = false,
  deadline = () => Number.POSITIVE_INFINITY,
}: SparqlClientOptions) => {
  let lastCall = 0
  const stats = { network: 0, cached: 0, retries: 0 }

  const query = async (sparql: string): Promise<SparqlJson> => {
    const key = `q-${createHash('sha1').update(sparql).digest('hex')}`
    const hit = await store.get<SparqlJson>(key)
    if (hit && (!requireBindings || Array.isArray(hit.results?.bindings))) {
      stats.cached++
      return hit
    }

    for (let attempt = 1; ; attempt++) {
      const since = Date.now() - lastCall
      if (since < gapMs) await wait(gapMs - since)
      lastCall = Date.now()
      stats.network++

      let res: Awaited<ReturnType<HttpGet>>
      try {
        res = await http(SPARQL_ENDPOINT, {
          method: 'POST',
          headers: {
            accept: 'application/sparql-results+json',
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ query: sparql }).toString(),
        })
      } catch (error) {
        if (!isTransientError(error)) throw error
        if (attempt >= maxAttempts) throw error
        stats.retries++
        await wait(Math.min(60_000, 2_000 * 2 ** (attempt - 1)))
        continue
      }

      if (res.status === 200) {
        const json = requireBindings
          ? parseAnswer(res.text)
          : (JSON.parse(res.text) as SparqlJson)
        if (!json) {
          throw new WikidataTransientError(
            'Wikidata SPARQL failed: unreadable answer'
          )
        }
        await store.set(key, json)
        return json
      }
      if (res.status === 403) throw new WikidataBanError(res.status)
      if (!RETRYABLE.has(res.status)) {
        throw new Error(`Wikidata SPARQL failed: HTTP ${res.status}`)
      }
      if (attempt >= maxAttempts) {
        throw new WikidataTransientError(
          `Wikidata SPARQL failed: HTTP ${res.status}`
        )
      }
      stats.retries++
      const retryAfter = Number(res.headers.get('retry-after'))
      const backoff =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1_000
          : Math.min(60_000, 2_000 * 2 ** (attempt - 1))
      if (backoff > MAX_RETRY_AFTER_MS || Date.now() + backoff >= deadline())
        throw new DeferredError()
      await wait(backoff)
    }
  }

  return { query, stats }
}

export type SparqlClient = ReturnType<typeof createSparqlClient>
