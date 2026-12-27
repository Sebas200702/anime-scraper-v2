/**
 * Article pages: spaced, only where robots.txt allows them, once per new URL.
 * A refusal leaves the outlet on its feed; it is never worked around.
 */
import { knownNewsUrls } from '../../repositories/news/signals.js'
import type { RawFeed } from '../../services/news.js'
import { FetchError } from '../httpError.js'
import { parseArticle } from './article.js'
import { pagesEnabled } from './enabled.js'
import { type Fetch, newsGet } from './http.js'
import { pinnedFetch } from './pinnedFetch.js'
import { isPublicHost } from './publicHost.js'
import { crawlDelayMs, robotsAllows } from './robots.js'

const PAGE_DELAY_MS = 3000
const MAX_PAGES = 25
const MAX_PAGE_BYTES = 1.5 * 1024 * 1024

export interface PageDeps {
  fetch?: Fetch
  sleep?: (ms: number) => Promise<unknown>
  known?: (urls: string[]) => Promise<Set<string>>
  isPublic?: (url: string) => Promise<boolean>
}

export const kindOf = (error: unknown) =>
  error instanceof FetchError ? error.kind : 'network'

export const isWall = (error: unknown) =>
  kindOf(error) === 'blocked' || kindOf(error) === 'auth'

/** Fallos pasajeros de una página: la tarea se reintenta. */
const RETRY = ['rate_limit', 'transient', 'timeout', 'network']

/**
 * Añade ids y cuerpo de la página. Devuelve si quedó algo sin leer y el error
 * pasajero que lo causó.
 */
export const readPages = async (
  raw: RawFeed,
  robots: string,
  deps: PageDeps
): Promise<{ complete: boolean; retry?: unknown }> => {
  if (!pagesEnabled()) return { complete: true }
  const isPublic = deps.isPublic ?? isPublicHost
  const known = await (deps.known ?? knownNewsUrls)(
    raw.entries.map((e) => e.url)
  )
  const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms))
  const delay = Math.max(PAGE_DELAY_MS, crawlDelayMs(robots))
  const pending = new Set<string>()
  let pages = 0
  let stopped = false
  let refused = false
  let retry: unknown
  for (const entry of raw.entries) {
    if (refused) break
    if (known.has(entry.url) || !robotsAllows(robots, entry.url)) continue
    if (stopped || pages >= MAX_PAGES) {
      pending.add(entry.url)
      continue
    }
    if (!(await isPublic(entry.url))) continue
    pages++
    await sleep(delay)
    try {
      const res = await newsGet(entry.url, {
        source: raw.feed.url,
        fetch: deps.fetch ?? pinnedFetch(),
        maxBytes: MAX_PAGE_BYTES,
        allow: (url) => robotsAllows(robots, url),
      })
      const article = parseArticle(raw.feed.id, res.text)
      entry.refs = article.refs
      entry.html = article.html || entry.html
      entry.enriched = true
    } catch (error) {
      if (['not_found', 'invalid_body'].includes(kindOf(error))) continue
      // A wall or a limit is an answer: the rest stays on the feed.
      refused = isWall(error)
      if (refused) {
        console.log(`news: ${raw.feed.id} refused a page (${kindOf(error)})`)
        continue
      }
      pending.add(entry.url)
      stopped = true
      if (RETRY.includes(kindOf(error))) retry = error
    }
  }
  raw.entries = raw.entries.filter((e) => !pending.has(e.url))
  return { complete: pending.size === 0, retry }
}
