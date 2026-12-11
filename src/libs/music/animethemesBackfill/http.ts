import { type HeaderReader, send } from '../../transport.js'

/** Generic client name: no contact data, no project identifiers. */
export const USER_AGENT = 'anime-music-backfill/1.0'

export interface HttpResult {
  status: number
  text: string
  headers: HeaderReader
}

export interface HttpOptions {
  method?: string
  body?: string
  headers?: Record<string, string>
  /** Proxy URL (already normalized); the pool always sets it. */
  proxy?: string
}

export type HttpGet = (
  url: string,
  options?: HttpOptions
) => Promise<HttpResult>

export const transportGet: HttpGet = (url, options = {}) =>
  send({
    url,
    method: options.method ?? 'GET',
    body: options.body,
    headers: {
      'user-agent': USER_AGENT,
      accept: 'application/json',
      ...options.headers,
    },
    proxy: options.proxy,
    headersTimeoutMs: 30_000,
    bodyTimeoutMs: 60_000,
    signal: AbortSignal.timeout(60_000),
  })

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Statuses that say "try again later", not "this proxy is banned". */
export const isTransientStatus = (status: number): boolean =>
  status === 408 || status === 425 || status >= 500
