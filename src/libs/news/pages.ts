/** Páginas de artículo (MAL): espaciadas y solo si robots.txt las permite. */
import { knownNewsUrls } from '../../repositories/news/signals.js'
import type { RawFeed } from '../../services/news.js'
import { FetchError } from '../httpError.js'
import { type Fetch, newsGet } from './http.js'
import { parseMalArticle } from './malPage.js'
import { crawlDelayMs, robotsAllows } from './robots.js'

const PAGE_DELAY_MS = 3000
const MAX_PAGES = 25

export interface PageDeps {
  fetch?: Fetch
  sleep?: (ms: number) => Promise<unknown>
  known?: (urls: string[]) => Promise<Set<string>>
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
  const known = await (deps.known ?? knownNewsUrls)(
    raw.entries.map((e) => e.url)
  )
  const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms))
  const delay = Math.max(PAGE_DELAY_MS, crawlDelayMs(robots))
  const pending = new Set<string>()
  let pages = 0
  let stopped = false
  let retry: unknown
  for (const entry of raw.entries) {
    if (known.has(entry.url) || !robotsAllows(robots, entry.url)) continue
    if (stopped || pages >= MAX_PAGES) {
      pending.add(entry.url)
      continue
    }
    pages++
    await sleep(delay)
    try {
      const res = await newsGet(entry.url, {
        source: raw.feed.url,
        fetch: deps.fetch,
      })
      const article = parseMalArticle(res.text)
      entry.refs = article.refs
      entry.html = article.html || entry.html
      entry.enriched = true
    } catch (error) {
      if (kindOf(error) === 'not_found') continue
      pending.add(entry.url)
      stopped ||= isWall(error) || kindOf(error) === 'rate_limit'
      if (RETRY.includes(kindOf(error))) retry = error
    }
  }
  raw.entries = raw.entries.filter((e) => !pending.has(e.url))
  return { complete: pending.size === 0, retry }
}
