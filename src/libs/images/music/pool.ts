import {
  type RateGate,
  type RateLimits,
  proxyKey,
} from '../../../core/rateGate.js'
import type { HttpGet, HttpOptions, HttpResult } from './http.js'
import { sleep } from './http.js'
import { isTransientStatus } from './transient.js'

/** The slice of `proxyManager` the pool needs (injectable for tests). */
export interface ProxySource {
  proxies: { url: string }[]
  acquire(): { url: string } | undefined
  reportFailure(url: string): void
  reportSuccess(url: string): void
}

export interface ProxyPoolOptions {
  proxies: ProxySource
  gate: RateGate
  http: HttpGet
  limits: RateLimits
  /** Retire a proxy after this many 403/407/429 answers (default 3). */
  strikeLimit?: number
  /** Sleep used while every proxy is cooling down / busy. */
  wait?: (ms: number) => Promise<void>
}

export class NoProxiesError extends Error {
  constructor() {
    super('No proxies available (proxies.json empty); refusing to go direct')
    this.name = 'NoProxiesError'
  }
}

const BAD_PROXY_STATUS = new Set([403, 407, 429])

/**
 * One request in flight per proxy, each proxy paced by the shared `RateGate`
 * under key `host|proxy` (per-IP quota). Never falls back to a direct
 * connection: with every proxy cooling down it waits and retries.
 */
export const createProxyPool = ({
  proxies,
  gate,
  http,
  limits,
  strikeLimit = 3,
  wait = sleep,
}: ProxyPoolOptions) => {
  const inFlight = new Set<string>()
  const strikes = new Map<string, number>()
  const stats = { requests: 0, retired: 0, proxyErrors: 0 }

  const pickProxy = async (): Promise<string> => {
    for (;;) {
      if (proxies.proxies.length === 0) throw new NoProxiesError()
      for (let i = 0; i <= proxies.proxies.length; i++) {
        const proxy = proxies.acquire()
        if (!proxy) break // all cooling down
        if (!inFlight.has(proxy.url)) {
          // Claimed synchronously: no other worker can take it meanwhile.
          inFlight.add(proxy.url)
          return proxy.url
        }
      }
      await wait(50)
    }
  }

  const retire = (url: string) => {
    stats.retired++
    // proxyManager drops a proxy from rotation once failures reach 10.
    for (let i = 0; i < 10; i++) proxies.reportFailure(url)
  }

  /**
   * GET through the pool. Resolves with the first answer that is not a proxy
   * problem; bad-proxy statuses (403/407/429) are retried on another proxy
   * until `maxTries`; transient statuses (408/425/5xx) are retried the same way.
   * The last answer is returned so the caller can decide (stop or fail the target).
   */
  const request = async (
    url: string,
    options: Omit<HttpOptions, 'proxy'> = {},
    maxTries = 8
  ): Promise<HttpResult> => {
    const host = new URL(url).host
    let last: HttpResult | undefined
    for (let attempt = 1; attempt <= maxTries; attempt++) {
      const proxy = await pickProxy()
      try {
        await gate.acquire(proxyKey(host, proxy), limits)
        stats.requests++
        const res = await http(url, { ...options, proxy })
        if (BAD_PROXY_STATUS.has(res.status)) {
          last = res
          const count = (strikes.get(proxy) ?? 0) + 1
          strikes.set(proxy, count)
          if (count >= strikeLimit) retire(proxy)
          else proxies.reportFailure(proxy)
          continue
        }
        if (isTransientStatus(res.status)) {
          // Not the proxy's fault (or unprovable): try another one.
          last = res
          continue
        }
        proxies.reportSuccess(proxy)
        return res
      } catch {
        stats.proxyErrors++
        proxies.reportFailure(proxy)
      } finally {
        inFlight.delete(proxy)
      }
    }
    if (last) return last
    throw new Error(`Request failed on ${maxTries} proxies: ${url}`)
  }

  return { request, stats, size: () => proxies.proxies.length }
}

export type ProxyPool = ReturnType<typeof createProxyPool>

/** Real pool over `core/proxyManager` + a shared `RateGate`. */
export const createDefaultProxyPool = async (
  http: HttpGet,
  limits: RateLimits
): Promise<ProxyPool> => {
  const { proxyManager } = await import('../../../core/proxyManager.js')
  const { RateGate } = await import('../../../core/rateGate.js')
  proxyManager.init()
  return createProxyPool({
    proxies: proxyManager,
    gate: new RateGate(),
    http,
    limits,
  })
}
