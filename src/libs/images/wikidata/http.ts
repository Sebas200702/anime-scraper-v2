import { type HeaderReader, send } from '../../transport.js'

/** Generic client name: no contact data, no project identifiers. */
export const USER_AGENT = 'anime-image-backfill/1.0'

/** Wikidata's server-side query limit is 60 s; wait slightly longer. */
export const CLIENT_TIMEOUT_MS = 65_000

export interface HttpResult {
  status: number
  text: string
  headers: HeaderReader
}

export interface HttpOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  /** Proxy URL (already normalized); omitted = direct connection. */
  proxy?: string
}

export type HttpGet = (
  url: string,
  options?: HttpOptions
) => Promise<HttpResult>

/** Default transport (undici/fetch via the shared `libs/transport`). */
export const transportGet: HttpGet = (url, options = {}) =>
  send({
    url,
    method: options.method ?? 'GET',
    headers: { 'user-agent': USER_AGENT, ...options.headers },
    body: options.body,
    proxy: options.proxy,
    headersTimeoutMs: CLIENT_TIMEOUT_MS,
    bodyTimeoutMs: CLIENT_TIMEOUT_MS,
    signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
  })

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
