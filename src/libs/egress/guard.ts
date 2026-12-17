/**
 * Fail-closed gate for provider traffic. While the egress tunnel is down no
 * request leaves: going out directly would show the server's real IP.
 */

/** The egress tunnel is down; says nothing about the source itself. */
export class EgressDownError extends Error {
  constructor(cause?: unknown) {
    super('egress tunnel down: request not sent directly', { cause })
    this.name = 'EgressDownError'
  }
}

export interface EgressGuard {
  /** Resolves once the tunnel works; `false` if it stays down. */
  ready(): Promise<boolean>
  /** Tests the tunnel now, after a request through it failed. */
  confirm(): Promise<boolean>
  /** `outages` counts every time a working tunnel went down. */
  status(): { readonly up: boolean; readonly outages: number }
  /** Proxy of this line; callers use their configured one when absent. */
  readonly proxyUrl?: string | undefined
  /** The line to use now, when the guard picks between several. */
  route?(): EgressGuard
}

let active: EgressGuard | undefined

/** Installed by the server; scripts run without a guard. */
export const setEgressGuard = (guard: EgressGuard | undefined): void => {
  active = guard
}

/**
 * Starts watching the tunnel. The returned function tells whether it was down
 * at any point since, even if it already recovered.
 */
export const watchEgress = (): (() => boolean) => {
  const guard = active
  if (guard === undefined) return () => false
  const start = guard.status()
  return () => {
    const { up, outages } = guard.status()
    return !start.up || !up || outages !== start.outages
  }
}

/**
 * Runs one proxied request. A failure caused by the tunnel is reported as
 * {@link EgressDownError}, so callers do not blame (and pause) the source.
 * `send` receives the proxy to use, when the guard chose one.
 */
export const throughEgress = async <T>(
  send: (proxyUrl?: string) => Promise<T>
): Promise<T> => {
  const guard = active
  if (guard === undefined) return send()
  if (!(await guard.ready())) throw new EgressDownError()
  // Judge the line this request used, even if the traffic moved to another.
  const line = guard.route?.() ?? guard
  const { outages } = line.status()
  try {
    return await send(line.proxyUrl)
  } catch (error) {
    if (!(await line.confirm()) || line.status().outages !== outages) {
      throw new EgressDownError(error)
    }
    throw error
  }
}
