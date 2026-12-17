import { EgressDownError, watchEgress } from './guard.js'

/**
 * Keeps a tunnel outage from looking like "this title has no sources".
 *
 * @remarks
 * Providers turn their own failures into empty results. An empty result
 * obtained while the tunnel was down proves nothing, so it becomes an
 * {@link EgressDownError}: the endpoints answer 503 and do not cache it.
 */
export const createEmptyCheck = <T>(
  isEmpty: (result: T) => boolean
): ((result: T) => T) => {
  const wasDown = watchEgress()
  return (result) => {
    if (isEmpty(result) && wasDown()) throw new EgressDownError()
    return result
  }
}

/** {@link createEmptyCheck} for a resolver that returns one promise. */
export const checkEmpty =
  <A extends unknown[], T>(
    resolve: (...args: A) => Promise<T>,
    isEmpty: (result: T) => boolean
  ) =>
  (...args: A): Promise<T> => {
    const check = createEmptyCheck(isEmpty)
    return resolve(...args).then(check)
  }

/** {@link createEmptyCheck} for a resolver with a first and a full result. */
export const checkUnresolved =
  <
    R,
    T extends { readonly resolved: boolean },
    H extends { readonly first: Promise<T>; readonly full: Promise<T> },
  >(
    start: (request: R) => H
  ) =>
  (request: R): H => {
    const check = createEmptyCheck<T>((result) => !result.resolved)
    const handle = start(request)
    const first = handle.first.then(check)
    const full = handle.full.then(check)
    // A caller awaits only one of the two; never leave the other unhandled.
    first.catch(() => undefined)
    full.catch(() => undefined)
    return { ...handle, first, full }
  }

/** HTTP status for a failed resolve: 503 says "retry later". */
export const resolveErrorStatus = (error: unknown): 500 | 503 =>
  error instanceof EgressDownError ? 503 : 500
