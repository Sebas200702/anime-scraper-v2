import { Impit } from 'impit'
import { getProviderProxyUrl } from '../video-providers/provider-proxy.js'

/**
 * Wraps `impit` (Chrome TLS/HTTP2 impersonation, already used by Miruro) as a
 * standard `typeof fetch` implementation for providers whose hosts sit behind
 * TLS-fingerprinting filters (without bypassing interactive CAPTCHAs).
 */
export const createImpitFetch = (
  proxyUrl: string | undefined = getProviderProxyUrl()
): typeof fetch => {
  const client = new Impit({
    browser: 'chrome',
    ...(proxyUrl ? { proxyUrl } : {}),
  })
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url
    const headers: Record<string, string> = {}
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value
      })
    }
    const response = await client.fetch(url, {
      method: (init?.method ?? 'GET') as 'GET' | 'POST' | 'HEAD',
      ...(init?.body !== undefined && init?.body !== null
        ? { body: String(init.body) }
        : {}),
      headers,
      timeout: 10_000,
    })
    return response as unknown as Response
  }) as typeof fetch
}
