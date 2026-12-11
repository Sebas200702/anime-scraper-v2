import { createHash, timingSafeEqual } from 'node:crypto'
import type { NormalizedMusicSource } from '../libs/music-providers/types.js'
import type {
  ResolveAndPromoteRequest,
  ResolveAndPromoteResult,
} from '../libs/video-providers/registry.js'

const DEFAULT_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000
const DEFAULT_PORT = 8098

export interface ProviderServerDeps {
  readonly providerIds: readonly string[]
  readonly subtitleProviderIds?: readonly string[]
  readonly secret?: string
  readonly negativeCacheTtlMs?: number
  readonly now?: () => number
  readonly resolve: (
    request: ResolveAndPromoteRequest
  ) => Promise<ResolveAndPromoteResult>
  /** `null` = the music id does not exist. Omit to disable the endpoint. */
  readonly resolveMusic?: (
    musicId: number
  ) => Promise<{ readonly sources: readonly NormalizedMusicSource[] } | null>
}

interface ParsedResolveBody extends ResolveAndPromoteRequest {
  readonly forceRefresh: boolean
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0

const verifyBearerSecret = (
  authHeader: string | null,
  expectedSecret: string
): boolean => {
  if (authHeader === null || !authHeader.startsWith('Bearer ')) {
    return false
  }
  const provided = authHeader.slice('Bearer '.length)
  const expectedDigest = createHash('sha256').update(expectedSecret).digest()
  const providedDigest = createHash('sha256').update(provided).digest()
  return (
    timingSafeEqual(expectedDigest, providedDigest) &&
    provided.length === expectedSecret.length
  )
}

const parseResolveBody = (
  raw: unknown
): { ok: true; value: ParsedResolveBody } | { ok: false; error: string } => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Request body must be a JSON object' }
  }
  const record = raw as Record<string, unknown>

  if (!isPositiveInteger(record.malId)) {
    return { ok: false, error: 'malId must be a positive integer' }
  }
  if (!isPositiveInteger(record.episodeNumber)) {
    return { ok: false, error: 'episodeNumber must be a positive integer' }
  }
  if (record.anilistId !== undefined && !isPositiveInteger(record.anilistId)) {
    return { ok: false, error: 'anilistId must be a positive integer' }
  }
  if (record.episodeId !== undefined && !isPositiveInteger(record.episodeId)) {
    return { ok: false, error: 'episodeId must be a positive integer' }
  }
  if (record.title !== undefined && typeof record.title !== 'string') {
    return { ok: false, error: 'title must be a string' }
  }
  if (
    record.forceRefresh !== undefined &&
    typeof record.forceRefresh !== 'boolean'
  ) {
    return { ok: false, error: 'forceRefresh must be a boolean' }
  }

  return {
    ok: true,
    value: {
      malId: record.malId,
      episodeNumber: record.episodeNumber,
      anilistId: record.anilistId,
      title: record.title,
      episodeId: record.episodeId,
      forceRefresh: record.forceRefresh ?? false,
    },
  }
}

const parseResolveMusicBody = (
  raw: unknown
): { ok: true; musicId: number } | { ok: false; error: string } => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Request body must be a JSON object' }
  }
  const { musicId } = raw as Record<string, unknown>
  if (!isPositiveInteger(musicId)) {
    return { ok: false, error: 'musicId must be a positive integer' }
  }
  return { ok: true, musicId }
}

export const createProviderServerHandler = (
  deps: ProviderServerDeps
): ((request: Request) => Promise<Response>) => {
  const negativeCacheTtlMs =
    deps.negativeCacheTtlMs ?? DEFAULT_NEGATIVE_CACHE_TTL_MS
  const now = deps.now ?? (() => Date.now())
  const inFlight = new Map<string, Promise<ResolveAndPromoteResult>>()
  const negativeCache = new Map<string, number>()
  const musicInFlight = new Map<
    number,
    Promise<{ readonly sources: readonly NormalizedMusicSource[] } | null>
  >()

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({
        ok: true,
        providers: [...deps.providerIds],
        ...(deps.subtitleProviderIds !== undefined
          ? { subtitleProviders: [...deps.subtitleProviderIds] }
          : {}),
      })
    }

    if (
      request.method === 'POST' &&
      url.pathname === '/v1/resolve-music' &&
      deps.resolveMusic !== undefined
    ) {
      if (deps.secret && deps.secret.length > 0) {
        if (
          !verifyBearerSecret(request.headers.get('authorization'), deps.secret)
        ) {
          return jsonResponse({ error: 'Unauthorized' }, 401)
        }
      }

      let rawBody: unknown
      try {
        rawBody = await request.json()
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400)
      }
      const parsed = parseResolveMusicBody(rawBody)
      if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400)

      const { musicId } = parsed
      let promise = musicInFlight.get(musicId)
      if (promise === undefined) {
        promise = deps.resolveMusic(musicId).finally(() => {
          musicInFlight.delete(musicId)
        })
        musicInFlight.set(musicId, promise)
      }
      try {
        const result = await promise
        if (result === null) return jsonResponse({ error: 'NotFound' }, 404)
        return jsonResponse({ sources: [...result.sources] })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Internal server error'
        return jsonResponse({ error: message }, 500)
      }
    }

    if (request.method === 'POST' && url.pathname === '/v1/resolve') {
      if (deps.secret && deps.secret.length > 0) {
        const authorized = verifyBearerSecret(
          request.headers.get('authorization'),
          deps.secret
        )
        if (!authorized) {
          return jsonResponse({ error: 'Unauthorized' }, 401)
        }
      }

      let rawBody: unknown
      try {
        rawBody = await request.json()
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400)
      }

      const parsed = parseResolveBody(rawBody)
      if (!parsed.ok) {
        return jsonResponse({ error: parsed.error }, 400)
      }

      const { forceRefresh, ...resolveReq } = parsed.value
      const cacheKey = `${resolveReq.malId}:${resolveReq.episodeNumber}`

      if (forceRefresh) {
        negativeCache.delete(cacheKey)
      } else {
        const expiresAt = negativeCache.get(cacheKey)
        if (expiresAt !== undefined) {
          if (now() < expiresAt) {
            return jsonResponse({
              resolved: false,
              cached: true,
              sourcesPromoted: 0,
              subtitlesPromoted: 0,
            })
          }
          negativeCache.delete(cacheKey)
        }
      }

      let promise = inFlight.get(cacheKey)
      if (promise === undefined) {
        promise = deps.resolve(resolveReq).finally(() => {
          inFlight.delete(cacheKey)
        })
        inFlight.set(cacheKey, promise)
      }

      try {
        const result = await promise
        if (!result.resolved) {
          negativeCache.set(cacheKey, now() + negativeCacheTtlMs)
        } else {
          negativeCache.delete(cacheKey)
        }

        return jsonResponse({
          resolved: result.resolved,
          sourcesPromoted: result.sourcesPromoted,
          subtitlesPromoted: result.subtitlesPromoted,
          providers: [...result.providers],
        })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Internal server error'
        return jsonResponse({ error: message }, 500)
      }
    }

    return jsonResponse({ error: 'Not found' }, 404)
  }
}
