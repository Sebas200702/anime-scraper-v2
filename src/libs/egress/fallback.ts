import { isSocksProxy, normalizeProxy } from '../transport.js'
import { TunnelMonitor, type TunnelMonitorOptions } from './tunnel-monitor.js'

/** Slower than WARP's check: standby probes spend paid proxy traffic. */
const CHECK_INTERVAL_MS = 120_000

/**
 * Reads `EGRESS_FALLBACK_PROXIES`: HTTP(S) proxies separated by commas or
 * spaces. Unusable entries are skipped (Bun ignores `socks` silently).
 */
export const parseFallbackProxies = (
  raw: string | undefined,
  credentials?: { user?: string; pass?: string }
): string[] => {
  const proxies = (raw ?? '')
    .split(/[\s,]+/)
    .map((entry) => normalizeProxy(entry, credentials))
    .filter(
      (proxy): proxy is string =>
        proxy !== null && /^https?:/.test(proxy) && !isSocksProxy(proxy)
    )
  return [...new Set(proxies)]
}

export interface FallbackLineOptions
  extends Omit<TunnelMonitorOptions, 'probe' | 'launch' | 'endpoints'> {
  readonly probe: (proxy: string) => Promise<boolean>
}

/**
 * A line over a list of proxies: stays on one while it works and moves to the
 * next when it fails. Status and logs name them `proxy-N`, never the URL,
 * which holds the credentials.
 */
export const createFallbackLine = (
  proxies: readonly string[],
  { probe, ...options }: FallbackLineOptions
): TunnelMonitor => {
  const byLabel = new Map(
    proxies.map((proxy, index) => [`proxy-${index + 1}`, proxy])
  )
  let current = proxies[0] ?? ''
  return new TunnelMonitor({
    checkIntervalMs: CHECK_INTERVAL_MS,
    settleMs: 0,
    ...options,
    proxyUrl: () => current,
    probe: () => probe(current),
    endpoints: [...byLabel.keys()],
    launch: async (label) => {
      current = byLabel.get(label) ?? current
    },
  })
}
