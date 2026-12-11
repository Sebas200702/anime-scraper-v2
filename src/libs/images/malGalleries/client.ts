import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { GalleryKind } from './constants.js'
import type { ProxyPacer } from './pacer.js'
import { galleryUrl } from './parse.js'

export interface GalleryRequest {
  url: string
  proxy: string
}

export interface GalleryResponse {
  status: number
  text: string
  location?: string | null
}

export interface FetchDeps {
  send: (req: GalleryRequest) => Promise<GalleryResponse>
  pacer: ProxyPacer
  cacheDir: string
  maxAttempts?: number
}

export type GalleryFetch =
  | { status: 'ok'; html: string; cached: boolean }
  | { status: 'not_found'; cached: boolean }
  | { status: 'failed'; reason: string }

const MIN_PAGE_BYTES = 5_000
const MAX_REDIRECTS = 3

const htmlPath = (dir: string, kind: GalleryKind, id: number) =>
  join(dir, kind, `${id}.html`)
const notFoundPath = (dir: string, kind: GalleryKind, id: number) =>
  join(dir, kind, `${id}.404`)

const readCached = async (path: string): Promise<string | undefined> =>
  readFile(path, 'utf8').catch(() => undefined)

const writeCache = async (path: string, body: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, body)
}

/** A real MAL page (not a WAF/proxy error page served with 200). */
const looksLikeMalPage = (text: string): boolean =>
  text.length >= MIN_PAGE_BYTES && /myanimelist/i.test(text)

/** One GET through `proxy`, following same-site redirects (undici does not). */
const getFollowing = async (
  deps: FetchDeps,
  url: string,
  proxy: string
): Promise<GalleryResponse> => {
  let current = url
  for (let hop = 0; ; hop++) {
    const res = await deps.send({ url: current, proxy })
    const redirected = res.status >= 300 && res.status < 400 && res.location
    if (!redirected || hop >= MAX_REDIRECTS) return res
    const next = new URL(res.location as string, current)
    if (!/(^|\.)myanimelist\.net$/.test(next.hostname)) return res
    current = next.toString()
  }
}

/**
 * Gallery page of one entity: cache first (HTML and 404 markers, so a rerun is
 * resumable and never refetches), then a proxied request. 429/403 retire the
 * proxy and retry on another one; 404 is final.
 */
export const fetchGalleryPage = async (
  kind: GalleryKind,
  id: number,
  deps: FetchDeps
): Promise<GalleryFetch> => {
  const cachedHtml = await readCached(htmlPath(deps.cacheDir, kind, id))
  if (cachedHtml !== undefined)
    return { status: 'ok', html: cachedHtml, cached: true }
  if ((await readCached(notFoundPath(deps.cacheDir, kind, id))) !== undefined)
    return { status: 'not_found', cached: true }

  const url = galleryUrl(kind, id)
  const attempts = deps.maxAttempts ?? 5
  let reason = 'no attempt made'

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const proxy = await deps.pacer.acquire()
    if (!proxy) return { status: 'failed', reason: 'proxy pool exhausted' }

    try {
      const res = await getFollowing(deps, url, proxy)
      if (res.status === 404 || res.status === 410) {
        deps.pacer.report(proxy, 'ok')
        await writeCache(
          notFoundPath(deps.cacheDir, kind, id),
          String(res.status)
        )
        return { status: 'not_found', cached: false }
      }
      if (res.status === 200 && looksLikeMalPage(res.text)) {
        deps.pacer.report(proxy, 'ok')
        await writeCache(htmlPath(deps.cacheDir, kind, id), res.text)
        return { status: 'ok', html: res.text, cached: false }
      }
      if (res.status === 429) deps.pacer.report(proxy, 'rate_limited')
      else if (res.status === 403 || res.status === 407)
        deps.pacer.report(proxy, 'blocked')
      else deps.pacer.report(proxy, 'fault')
      reason = `HTTP ${res.status}`
    } catch (error) {
      deps.pacer.report(proxy, 'fault')
      reason = error instanceof Error ? error.message : String(error)
    }
  }
  return { status: 'failed', reason }
}
