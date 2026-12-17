import { createHash, timingSafeEqual } from 'node:crypto'
import {
  checkEmpty,
  checkUnresolved,
  resolveErrorStatus,
} from '../libs/egress/resolve-check.js'
import type {
  MangaPages,
  MangaResolveHandle,
  MangaResolveRequest,
} from '../libs/manga-providers/types.js'
import type { ResolvedLyrics } from '../libs/music-providers/lyrics-types.js'
import { createMusicIdRoute } from '../libs/music-providers/music-id-route.js'
import type { MusicPreview } from '../libs/music-providers/preview-types.js'
import type { NormalizedMusicSource } from '../libs/music-providers/types.js'
import type {
  ResolveAndPromoteRequest,
  ResolveAndPromoteResult,
  ResolveHandle,
  ResolveMode,
} from '../libs/video-providers/registry.js'
import { createMangaRoutes } from './mangaRoutes.js'

const DEFAULT_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000
const DEFAULT_PORT = 8098

export interface ProviderServerDeps {
  readonly providerIds: readonly string[]
  readonly subtitleProviderIds?: readonly string[]
  readonly secret?: string
  readonly negativeCacheTtlMs?: number
  /** How long a completed resolve stays joinable. Default 30 s. */
  readonly resultRetentionMs?: number
  readonly now?: () => number
  readonly resolve: (
    request: ResolveAndPromoteRequest
  ) => Promise<ResolveAndPromoteResult>
  /**
   * Starts one incremental resolve exposing a first-promotion signal and the
   * full completion. When omitted, `resolve` is used for both.
   */
  readonly start?: (request: ResolveAndPromoteRequest) => ResolveHandle
  /** `null` = the music id does not exist. Omit to disable the endpoint. */
  readonly resolveMusic?: (
    musicId: number
  ) => Promise<{ readonly sources: readonly NormalizedMusicSource[] } | null>
  /** `null` = the music id does not exist. Omit to disable the endpoint. */
  readonly resolvePreview?: (
    musicId: number
  ) => Promise<{ readonly previews: readonly MusicPreview[] } | null>
  /** `null` = the music id does not exist. Omit to disable the endpoint. */
  readonly resolveLyrics?: (
    musicId: number
  ) => Promise<{ readonly lyrics: ResolvedLyrics | null } | null>
  /** Starts one on-demand manga chapter resolve. Omit to disable the route. */
  readonly startMangaResolve?: (
    request: MangaResolveRequest
  ) => MangaResolveHandle
  /** Stateless page lookup for one chapter. Omit to disable the route. */
  readonly resolveMangaPages?: (
    provider: string,
    ref: string,
    language?: string
  ) => Promise<MangaPages | undefined>
}

interface ParsedResolveBody extends ResolveAndPromoteRequest {
  readonly forceRefresh: boolean
  readonly mode: ResolveMode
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
  if (
    record.mode !== undefined &&
    record.mode !== 'first' &&
    record.mode !== 'all'
  ) {
    return { ok: false, error: "mode must be 'first' or 'all'" }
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
      mode: record.mode ?? 'all',
    },
  }
}

const PENDING_RESULT: ResolveAndPromoteResult = {
  resolved: false,
  sourcesPromoted: 0,
  subtitlesPromoted: 0,
  providers: [],
  complete: false,
  pendingProviders: [],
  sources: [],
  subtitles: [],
}

/** How long a finished resolve stays joinable so a retry reads its result. */
const DEFAULT_RESULT_RETENTION_MS = 30_000

export const createProviderServerHandler = (
  deps: ProviderServerDeps
): ((request: Request) => Promise<Response>) => {
  const negativeCacheTtlMs =
    deps.negativeCacheTtlMs ?? DEFAULT_NEGATIVE_CACHE_TTL_MS
  const resultRetentionMs =
    deps.resultRetentionMs ?? DEFAULT_RESULT_RETENTION_MS
  const now = deps.now ?? (() => Date.now())
  const inFlight = new Map<string, ResolveHandle>()
  const negativeCache = new Map<string, number>()
  const startResolve = checkUnresolved(
    deps.start ??
      ((request: ResolveAndPromoteRequest): ResolveHandle => {
        const promise = deps.resolve(request)
        let latest: ResolveAndPromoteResult | undefined
        promise.then(
          (result) => {
            latest = result
          },
          () => undefined
        )
        return {
          first: promise,
          full: promise,
          current: () => latest ?? PENDING_RESULT,
        }
      })
  )
  const isAuthorized = (request: Request): boolean =>
    !deps.secret ||
    deps.secret.length === 0 ||
    verifyBearerSecret(request.headers.get('authorization'), deps.secret)
  const musicRoutes = new Map<string, (request: Request) => Promise<Response>>()
  if (deps.resolveMusic) {
    const resolveMusic = checkEmpty(
      deps.resolveMusic,
      (result) => result?.sources.length === 0
    )
    musicRoutes.set(
      '/v1/resolve-music',
      createMusicIdRoute({
        resolve: resolveMusic,
        isAuthorized,
        json: jsonResponse,
        toBody: (result) => ({ sources: [...result.sources] }),
      })
    )
  }
  if (deps.resolvePreview) {
    const resolvePreview = checkEmpty(
      deps.resolvePreview,
      (result) => result?.previews.length === 0
    )
    musicRoutes.set(
      '/v1/resolve-preview',
      createMusicIdRoute({
        resolve: resolvePreview,
        isAuthorized,
        json: jsonResponse,
        toBody: (result) => ({ previews: [...result.previews] }),
      })
    )
  }
  if (deps.resolveLyrics) {
    musicRoutes.set(
      '/v1/resolve-lyrics',
      createMusicIdRoute({
        resolve: checkEmpty(
          deps.resolveLyrics,
          (result) => result?.lyrics === null
        ),
        isAuthorized,
        json: jsonResponse,
      })
    )
  }

  const mangaRoutes = createMangaRoutes({
    startResolve: deps.startMangaResolve,
    resolvePages: deps.resolveMangaPages,
    isAuthorized,
    json: jsonResponse,
    negativeCacheTtlMs,
    now,
  })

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

    const musicRoute =
      request.method === 'POST' ? musicRoutes.get(url.pathname) : undefined
    if (musicRoute) return musicRoute(request)

    const mangaRoute =
      request.method === 'POST' ? mangaRoutes.get(url.pathname) : undefined
    if (mangaRoute) return mangaRoute(request)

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

      const { forceRefresh, mode, ...resolveReq } = parsed.value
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
              complete: true,
              pendingProviders: [],
              sources: [],
              subtitles: [],
            })
          }
          negativeCache.delete(cacheKey)
        }
      }

      let handle = inFlight.get(cacheKey)
      if (forceRefresh && handle?.current().complete) {
        inFlight.delete(cacheKey)
        handle = undefined
      }
      if (handle === undefined) {
        const started = startResolve(resolveReq)
        const entry: ResolveHandle = started
        // Negative cache and in-flight cleanup happen once, on full completion.
        started.full.then(
          (result) => {
            // Empty results are governed by the negative cache; only a
            // resolved handle stays joinable so a retry can read it.
            if (result.resolved) {
              const timer = setTimeout(() => {
                if (inFlight.get(cacheKey) === entry) inFlight.delete(cacheKey)
              }, resultRetentionMs)
              timer.unref?.()
            } else if (inFlight.get(cacheKey) === entry) {
              inFlight.delete(cacheKey)
            }
            if (!result.resolved) {
              negativeCache.set(cacheKey, now() + negativeCacheTtlMs)
            } else {
              negativeCache.delete(cacheKey)
            }
          },
          () => {
            if (inFlight.get(cacheKey) === entry) inFlight.delete(cacheKey)
          }
        )
        inFlight.set(cacheKey, entry)
        handle = entry
      }

      try {
        const settled = await (mode === 'first' ? handle.first : handle.full)
        const result = mode === 'first' ? handle.current() : settled
        return jsonResponse({
          resolved: result.resolved,
          sourcesPromoted: result.sourcesPromoted,
          subtitlesPromoted: result.subtitlesPromoted,
          providers: [...result.providers],
          complete: result.complete,
          pendingProviders: [...result.pendingProviders],
          sources: [...result.sources],
          subtitles: [...result.subtitles],
        })
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Internal server error'
        return jsonResponse({ error: message }, resolveErrorStatus(error))
      }
    }

    return jsonResponse({ error: 'Not found' }, 404)
  }
}
