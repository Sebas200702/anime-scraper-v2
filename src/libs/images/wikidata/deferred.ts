/** Asked to wait longer than a run can: what is left stays due. */
export class DeferredError extends Error {
  constructor() {
    super('Asked to wait past this run; the rest is left for the next one')
    this.name = 'DeferredError'
  }
}

/** The longest `Retry-After` a run sits out. */
export const MAX_RETRY_AFTER_MS = 120_000
