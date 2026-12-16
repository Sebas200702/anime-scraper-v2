import type { TunnelStatus } from './tunnel-monitor.js'

export const DEFAULT_UNHEALTHY_AFTER_MS = 10 * 60 * 1000

/** Seconds from `EGRESS_UNHEALTHY_AFTER_SECONDS`; invalid values use the default. */
export const parseUnhealthyAfterMs = (raw: string | undefined): number => {
  if (!raw || !/^\d+$/.test(raw.trim())) return DEFAULT_UNHEALTHY_AFTER_MS
  const seconds = Number(raw.trim())
  return seconds > 0 ? seconds * 1000 : DEFAULT_UNHEALTHY_AFTER_MS
}

/** True when the tunnel has been continuously down for longer than the limit. */
export const isEgressUnhealthy = (
  status: TunnelStatus | null,
  now: number,
  thresholdMs: number
): boolean => {
  if (!status || status.up) return false
  return now - Date.parse(status.since) > thresholdMs
}

/**
 * Stateful wrapper around `isEgressUnhealthy` that warns once per outage, so
 * the reason for the container restart is visible in `docker logs`.
 */
export const createEgressWatch = (
  thresholdMs: number,
  warn: (message: string) => void = console.warn
) => {
  let warned = false
  return (status: TunnelStatus | null, now: number): boolean => {
    const unhealthy = isEgressUnhealthy(status, now, thresholdMs)
    if (!unhealthy) warned = false
    else if (!warned) {
      warned = true
      warn(
        `[egress] tunnel down for more than ${Math.round(thresholdMs / 1000)}s: /health now answers 503 so the container gets replaced`
      )
    }
    return unhealthy
  }
}
