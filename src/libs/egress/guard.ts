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
}

let active: EgressGuard | undefined

/** Installed by the server; scripts run without a guard. */
export const setEgressGuard = (guard: EgressGuard | undefined): void => {
  active = guard
}

/**
 * Runs one proxied request. A failure caused by the tunnel is reported as
 * {@link EgressDownError}, so callers do not blame (and pause) the source.
 */
export const throughEgress = async <T>(send: () => Promise<T>): Promise<T> => {
  const guard = active
  if (guard === undefined) return send()
  if (!(await guard.ready())) throw new EgressDownError()
  try {
    return await send()
  } catch (error) {
    if (!(await guard.confirm())) throw new EgressDownError(error)
    throw error
  }
}
