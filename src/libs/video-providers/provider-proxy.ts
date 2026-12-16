import { throughEgress } from '../egress/guard.js'

/**
 * Optional outbound proxy for every provider (video, manga, music).
 *
 * @remarks
 * It hides the server's IP, which some sites also block (403). With
 * `WARP_WIREGUARD_CONF_B64` the server starts a WARP `wireproxy` and sets
 * `PROVIDER_PROXY_URL` (see `libs/egress`). While that tunnel is down requests
 * fail; they never go out directly. Only HTTP(S) proxies are accepted: Bun's
 * `fetch` would silently ignore a `socks5://` URL and go out directly.
 */

const HTTP_PROXY = /^https?:\/\/[^\s/]+/i
const SOCKS_PROXY = /^socks/i

/** Where the server's own WARP `wireproxy` listens inside the container. */
export const WARP_PROXY_URL = 'http://127.0.0.1:1081'

/**
 * Returns the validated proxy URL from the environment. Without one,
 * production uses the WARP address (so server and `docker exec` scripts fail
 * instead of going direct) and development gets `undefined`.
 */
export const getProviderProxyUrl = (
  env: Record<string, string | undefined> = process.env
): string | undefined => {
  const raw = env.PROVIDER_PROXY_URL?.trim()
  if (!raw) return env.NODE_ENV === 'production' ? WARP_PROXY_URL : undefined
  if (SOCKS_PROXY.test(raw)) {
    throw new Error(
      'PROVIDER_PROXY_URL must be an http(s):// proxy; socks is not supported by the provider fetchers'
    )
  }
  if (!HTTP_PROXY.test(raw)) {
    throw new Error(
      `PROVIDER_PROXY_URL is not a valid http(s):// URL: ${raw.replace(/\/\/[^@/]*@/, '//***@')}`
    )
  }
  return raw
}

/**
 * `fetch` that sends every request through the provider proxy (Bun's `proxy`
 * option), or the plain global `fetch` when no proxy is configured.
 */
export const createProviderFetch = (
  proxyUrl: string | undefined = getProviderProxyUrl()
): typeof fetch => {
  if (!proxyUrl) return globalThis.fetch
  return ((input, init) =>
    throughEgress((route) =>
      globalThis.fetch(input, {
        ...init,
        proxy: route ?? proxyUrl,
      } as unknown as RequestInit)
    )) as typeof fetch
}
