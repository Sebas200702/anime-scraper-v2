import type { TunnelStatus } from './tunnel-monitor.js'

export const DEFAULT_UNHEALTHY_AFTER_MS = 10 * 60 * 1000

/** Seconds from `EGRESS_UNHEALTHY_AFTER_SECONDS`; invalid values use the default. */
export const parseUnhealthyAfterMs = (raw: string | undefined): number => {
  if (!raw || !/^\d+$/.test(raw.trim())) return DEFAULT_UNHEALTHY_AFTER_MS
  const seconds = Number(raw.trim())
  return seconds > 0 ? seconds * 1000 : DEFAULT_UNHEALTHY_AFTER_MS
}

/** True when the tunnel has been continuously down for longer than the limit. */
export const isEgressDown = (
  status: TunnelStatus | null,
  now: number,
  thresholdMs: number
): boolean => {
  if (!status || status.up) return false
  return now - Date.parse(status.since) > thresholdMs
}

export interface EgressVerdict {
  /** Down for longer than the limit. */
  readonly down: boolean
  /** Replacing the container may help: `/health` should answer 503. */
  readonly replace: boolean
}

/**
 * Judges the tunnel for `/health` and warns once per outage.
 *
 * @remarks
 * Only a tunnel that worked in this process asks for a replacement. One that
 * never came up has a cause a new container would inherit (revoked account,
 * blocked UDP, missing profile): replacing it would loop forever and kill the
 * ingest runs, which do not use the tunnel.
 */
export const createEgressWatch = (
  thresholdMs: number,
  warn: (message: string) => void = console.warn
) => {
  let warned = false
  return (status: TunnelStatus | null, now: number): EgressVerdict => {
    const down = isEgressDown(status, now, thresholdMs)
    const replace = down && (status?.outages ?? 0) > 0
    if (down && !warned) {
      const action = replace
        ? '/health now answers 503 so the container gets replaced'
        : 'it never worked in this container, so a restart will not help: check WARP_WIREGUARD_CONF_B64, outbound UDP and EGRESS_FALLBACK_PROXIES'
      warn(
        `[egress] tunnel down for more than ${Math.round(thresholdMs / 1000)}s: ${action}`
      )
    }
    warned = down
    return { down, replace }
  }
}
