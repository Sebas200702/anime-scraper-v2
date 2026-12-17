import { resolveErrorStatus } from '../egress/resolve-check.js'

/**
 * Shared shape of the `{ musicId }` provider-server endpoints
 * (`/v1/resolve-music`, `/v1/resolve-preview`, `/v1/resolve-lyrics`):
 * bearer check, body validation, in-flight de-dup, `null` -> 404.
 */

export interface MusicIdRouteOptions<T> {
  /** `null` = the music id does not exist. */
  readonly resolve: (musicId: number) => Promise<T | null>
  readonly isAuthorized: (request: Request) => boolean
  readonly json: (body: unknown, status?: number) => Response
  /** Maps the resolver result to the JSON body; defaults to identity. */
  readonly toBody?: (result: T) => unknown
}

const parseMusicId = (
  raw: unknown
): { ok: true; musicId: number } | { ok: false; error: string } => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Request body must be a JSON object' }
  }
  const { musicId } = raw as Record<string, unknown>
  if (
    typeof musicId !== 'number' ||
    !Number.isInteger(musicId) ||
    musicId <= 0
  ) {
    return { ok: false, error: 'musicId must be a positive integer' }
  }
  return { ok: true, musicId }
}

export const createMusicIdRoute = <T>(
  options: MusicIdRouteOptions<T>
): ((request: Request) => Promise<Response>) => {
  const inFlight = new Map<number, Promise<T | null>>()
  const { json } = options

  return async (request) => {
    if (!options.isAuthorized(request)) {
      return json({ error: 'Unauthorized' }, 401)
    }
    let rawBody: unknown
    try {
      rawBody = await request.json()
    } catch {
      return json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = parseMusicId(rawBody)
    if (!parsed.ok) return json({ error: parsed.error }, 400)

    const { musicId } = parsed
    let promise = inFlight.get(musicId)
    if (promise === undefined) {
      promise = options.resolve(musicId).finally(() => {
        inFlight.delete(musicId)
      })
      inFlight.set(musicId, promise)
    }
    try {
      const result = await promise
      if (result === null) return json({ error: 'NotFound' }, 404)
      return json(options.toBody ? options.toBody(result) : result)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Internal server error'
      return json({ error: message }, resolveErrorStatus(error))
    }
  }
}
