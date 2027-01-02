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

/**
 * `/v1/resolve-manga` and `/v1/resolve-manga-pages`: on-demand manga chapters.
 * Kept out of `providerServer.ts`, which injects the deps and the auth check.
 */

const MAX_REF_LENGTH = 2048

export interface MangaRouteOptions {
  readonly startResolve?: (request: MangaResolveRequest) => MangaResolveHandle
  readonly resolvePages?: (
    provider: string,
    ref: string,
    language?: string
  ) => Promise<MangaPages | undefined>
  readonly isAuthorized: (request: Request) => boolean
  readonly json: (body: unknown, status?: number) => Response
  readonly negativeCacheTtlMs: number
  readonly now: () => number
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

interface ParsedResolve {
  readonly request: MangaResolveRequest
  readonly forceRefresh: boolean
  readonly mode: 'first' | 'all'
}

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

const asBody = (raw: unknown): Record<string, unknown> | undefined =>
  raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : undefined

const parseResolveBody = (raw: unknown): Parsed<ParsedResolve> => {
  const body = asBody(raw)
  if (body === undefined) {
    return { ok: false, error: 'Request body must be a JSON object' }
  }
  if (!isPositiveInteger(body.malId)) {
    return { ok: false, error: 'malId must be a positive integer' }
  }
  if (body.anilistId !== undefined && !isPositiveInteger(body.anilistId)) {
    return { ok: false, error: 'anilistId must be a positive integer' }
  }
  if (body.title !== undefined && typeof body.title !== 'string') {
    return { ok: false, error: 'title must be a string' }
  }
  if (body.synonyms !== undefined && !isStringArray(body.synonyms)) {
    return { ok: false, error: 'synonyms must be an array of strings' }
  }
  if (body.languages !== undefined && !isStringArray(body.languages)) {
    return { ok: false, error: 'languages must be an array of strings' }
  }
  if (
    body.forceRefresh !== undefined &&
    typeof body.forceRefresh !== 'boolean'
  ) {
    return { ok: false, error: 'forceRefresh must be a boolean' }
  }
  if (body.mode !== undefined && body.mode !== 'first' && body.mode !== 'all') {
    return { ok: false, error: "mode must be 'first' or 'all'" }
  }
  return {
    ok: true,
    value: {
      request: {
        malId: body.malId,
        ...(body.anilistId !== undefined ? { anilistId: body.anilistId } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.synonyms !== undefined ? { synonyms: body.synonyms } : {}),
        ...(body.languages !== undefined ? { languages: body.languages } : {}),
      },
      forceRefresh: body.forceRefresh ?? false,
      mode: body.mode ?? 'all',
    },
  }
}

interface ParsedPages {
  readonly provider: string
  readonly ref: string
  readonly language?: string
}

const isNonEmpty = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max

const parsePagesBody = (raw: unknown): Parsed<ParsedPages> => {
  const body = asBody(raw)
  if (body === undefined) {
    return { ok: false, error: 'Request body must be a JSON object' }
  }
  if (!isNonEmpty(body.provider, 64)) {
    return { ok: false, error: 'provider must be a non-empty string' }
  }
  if (!isNonEmpty(body.ref, MAX_REF_LENGTH)) {
    return { ok: false, error: 'ref must be a non-empty string' }
  }
  if (body.language !== undefined && typeof body.language !== 'string') {
    return { ok: false, error: 'language must be a string' }
  }
  return {
    ok: true,
    value: {
      provider: body.provider,
      ref: body.ref,
      ...(body.language !== undefined ? { language: body.language } : {}),
    },
  }
}

const readJson = async (request: Request): Promise<Parsed<unknown>> => {
  try {
    return { ok: true, value: await request.json() }
  } catch {
    return { ok: false, error: 'Invalid JSON body' }
  }
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Internal server error'

const createResolveRoute = (
  startResolve: (request: MangaResolveRequest) => MangaResolveHandle,
  options: MangaRouteOptions
): ((request: Request) => Promise<Response>) => {
  const { json, now } = options
  const inFlight = new Map<string, MangaResolveHandle>()
  const negativeCache = new Map<string, number>()

  return async (request) => {
    if (!options.isAuthorized(request)) {
      return json({ error: 'Unauthorized' }, 401)
    }
    const raw = await readJson(request)
    if (!raw.ok) return json({ error: raw.error }, 400)
    const parsed = parseResolveBody(raw.value)
    if (!parsed.ok) return json({ error: parsed.error }, 400)

    const { request: resolveRequest, forceRefresh, mode } = parsed.value
    const languages = [...(resolveRequest.languages ?? [])].sort().join(',')
    const key = `${resolveRequest.malId}:${languages}`

    if (forceRefresh) {
      negativeCache.delete(key)
    } else {
      const expiresAt = negativeCache.get(key)
      if (expiresAt !== undefined) {
        if (now() < expiresAt) {
          return json({
            resolved: false,
            cached: true,
            chaptersPromoted: 0,
            providers: [],
            complete: true,
            pendingProviders: [],
          })
        }
        negativeCache.delete(key)
      }
    }

    let handle = inFlight.get(key)
    if (handle === undefined) {
      const started = startResolve(resolveRequest)
      // Negative cache and in-flight cleanup happen once, on full completion.
      started.full.then(
        (result) => {
          if (inFlight.get(key) === started) inFlight.delete(key)
          if (result.resolved) negativeCache.delete(key)
          else negativeCache.set(key, now() + options.negativeCacheTtlMs)
        },
        () => {
          if (inFlight.get(key) === started) inFlight.delete(key)
        }
      )
      inFlight.set(key, started)
      handle = started
    }

    try {
      const result = await (mode === 'first' ? handle.first : handle.full)
      return json({
        resolved: result.resolved,
        chaptersPromoted: result.chaptersPromoted,
        providers: [...result.providers],
        complete: result.complete,
        pendingProviders: [...result.pendingProviders],
        ...(result.languages ? { languages: [...result.languages] } : {}),
      })
    } catch (error) {
      return json({ error: errorMessage(error) }, resolveErrorStatus(error))
    }
  }
}

const createPagesRoute = (
  resolvePages: NonNullable<MangaRouteOptions['resolvePages']>,
  options: MangaRouteOptions
): ((request: Request) => Promise<Response>) => {
  const { json } = options
  return async (request) => {
    if (!options.isAuthorized(request)) {
      return json({ error: 'Unauthorized' }, 401)
    }
    const raw = await readJson(request)
    if (!raw.ok) return json({ error: raw.error }, 400)
    const parsed = parsePagesBody(raw.value)
    if (!parsed.ok) return json({ error: parsed.error }, 400)

    try {
      const { provider, ref, language } = parsed.value
      const result = await resolvePages(provider, ref, language)
      const hasPages = result !== undefined && result.pages.length > 0
      const hasText =
        result !== undefined &&
        result.text !== undefined &&
        result.text.length > 0
      if (result === undefined || (!hasPages && !hasText)) {
        return json({ resolved: false, pages: [], pageCount: 0 })
      }
      return json({
        resolved: true,
        ...(result.format !== undefined ? { format: result.format } : {}),
        pages: result.pages.map(({ url }) => ({ url })),
        ...(result.text !== undefined ? { text: [...result.text] } : {}),
        ...(result.headers !== undefined
          ? { headers: { ...result.headers } }
          : {}),
        pageCount: hasPages ? result.pages.length : (result.text?.length ?? 0),
      })
    } catch (error) {
      return json({ error: errorMessage(error) }, resolveErrorStatus(error))
    }
  }
}

/** Routes keyed by path; a route is present only when its dep is injected. */
export const createMangaRoutes = (
  options: MangaRouteOptions
): Map<string, (request: Request) => Promise<Response>> => {
  const routes = new Map<string, (request: Request) => Promise<Response>>()
  if (options.startResolve) {
    routes.set(
      '/v1/resolve-manga',
      createResolveRoute(checkUnresolved(options.startResolve), options)
    )
  }
  if (options.resolvePages) {
    routes.set(
      '/v1/resolve-manga-pages',
      createPagesRoute(
        checkEmpty(
          options.resolvePages,
          (result) =>
            result === undefined ||
            (result.pages.length === 0 && (result.text?.length ?? 0) === 0)
        ),
        options
      )
    )
  }
  return routes
}
