/**
 * In-process Miruro page fetcher. Uses `impit` (Chrome TLS/HTTP2 fingerprint)
 * so no external sidecar service is needed. Failures carry a stable `code`
 * (same vocabulary as `FetchErrorKind`) so seeds and canaries can report them.
 */
import { Impit } from 'impit'
import { throughEgress } from '../egress/guard.js'
import { classifyStatus } from '../httpError.js'
import { getProviderProxyUrl } from '../video-providers/provider-proxy.js'

export const DEFAULT_MIRURO_FETCH_TIMEOUT_MS = 30_000

export type MiruroFetchText = (url: string) => Promise<string>

export class MiruroFetchError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'MiruroFetchError'
  }
}

const clients = new Map<string | undefined, Impit>()

const getClient = (proxyUrl = getProviderProxyUrl()): Impit => {
  let client = clients.get(proxyUrl)
  if (client === undefined) {
    client = new Impit({ browser: 'chrome', ...(proxyUrl ? { proxyUrl } : {}) })
    clients.set(proxyUrl, client)
  }
  return client
}

export const fetchMiruroHtml: MiruroFetchText = async (url) => {
  let response: Awaited<ReturnType<Impit['fetch']>>
  try {
    const send = (route?: string) =>
      getClient(route).fetch(url, { timeout: DEFAULT_MIRURO_FETCH_TIMEOUT_MS })
    response = await (getProviderProxyUrl() ? throughEgress(send) : send())
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    const code = /timeout/i.test(name) ? 'timeout' : 'network'
    throw new MiruroFetchError(
      code,
      `${code} fetching ${url}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (!response.ok) {
    throw new MiruroFetchError(
      classifyStatus(response.status),
      `HTTP ${response.status} for ${url}`
    )
  }
  return await response.text()
}
