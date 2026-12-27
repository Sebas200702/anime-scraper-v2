/**
 * HTTP de un lector de feeds: User-Agent genérico, sin proxy, peticiones
 * condicionales, solo el host de la fuente y con tope de tamaño. Un bloqueo no
 * se rodea: se reporta.
 */
import {
  FetchError,
  classifyStatus,
  isChallengeBody,
  parseRetryAfter,
} from '../httpError.js'
import { NEWS_USER_AGENT } from './robots.js'
import { isDowngrade, onHost } from './url.js'

export const MAX_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 20_000
const MAX_REDIRECTS = 3

export interface NewsResponse {
  status: number
  text: string
  etag?: string
  lastModified?: string
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>

const readCapped = async (res: Response, url: string, max: number) => {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength
    if (size > max)
      throw new FetchError({
        kind: 'invalid_body',
        url,
        message: `Response over ${max} bytes for ${url}`,
      })
    chunks.push(chunk)
  }
  return new TextDecoder().decode(Buffer.concat(chunks))
}

export const newsGet = async (
  url: string,
  options: {
    source: string
    etag?: string
    lastModified?: string
    fetch?: Fetch
    maxBytes?: number
    /** Asked of every URL, each redirect included. */
    allow?: (url: string) => boolean
  }
): Promise<NewsResponse> => {
  const { source, etag, lastModified } = options
  const headers: Record<string, string> = {
    'User-Agent': NEWS_USER_AGENT,
    Accept: 'application/rss+xml, application/xml, text/html;q=0.8',
    ...(etag ? { 'If-None-Match': etag } : {}),
    ...(lastModified ? { 'If-Modified-Since': lastModified } : {}),
  }
  let target = url
  const refuse = (why: string) =>
    new FetchError({
      kind: 'invalid_body',
      url: target,
      message: `${why}: ${target}`,
    })
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!onHost(target, source)) throw refuse('Off-host URL refused')
    if (isDowngrade(source, target)) throw refuse('HTTP refused')
    if (options.allow?.(target) === false) throw refuse('Refused by robots.txt')
    let res: Response
    try {
      res = await (options.fetch ?? fetch)(target, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      if (error instanceof FetchError) throw error
      throw new FetchError({ kind: 'network', url: target, cause: error })
    }
    if (res.status === 304) return { status: 304, text: '' }
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      target = new URL(location, target).toString()
      continue
    }
    const challenged = res.headers.get('cf-mitigated') === 'challenge'
    if (challenged)
      throw new FetchError({ kind: 'blocked', url: target, status: res.status })
    if (!res.ok) {
      const kind = classifyStatus(res.status)
      throw new FetchError({
        kind,
        url: target,
        status: res.status,
        retryAfterMs: parseRetryAfter(res.headers.get('retry-after')),
        // "fetch failed": así la cola lo reconoce como fallo pasajero.
        ...(kind === 'transient'
          ? {
              message: `HTTP ${res.status} (transient), fetch failed for ${target}`,
            }
          : {}),
      })
    }
    const text = await readCapped(res, target, options.maxBytes ?? MAX_BYTES)
    if (isWall(text))
      throw new FetchError({ kind: 'blocked', url: target, status: res.status })
    return {
      status: res.status,
      text,
      etag: res.headers.get('etag') ?? undefined,
      lastModified: res.headers.get('last-modified') ?? undefined,
    }
  }
  throw new FetchError({
    kind: 'invalid_body',
    url,
    message: `Too many redirects for ${url}`,
  })
}

/**
 * Un challenge es una página HTML corta. Un feed o un robots.txt que digan
 * "Just a Moment" o "captcha" no lo son.
 */
const isWall = (text: string) =>
  text.length < 15_000 &&
  /^\s*<(!doctype html|html|head)/i.test(text) &&
  isChallengeBody(text)
