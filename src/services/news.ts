import { FetchError } from '../libs/httpError.js'
/**
 * Lectura de un feed de noticias: una petición condicional por corrida y, solo
 * donde el feed no trae ids de MAL, la página de cada artículo nuevo, espaciada
 * y con robots.txt. Un bloqueo o challenge no se reintenta ni se rodea.
 */
import { newsFeed } from '../libs/news/feeds.js'
import { type Fetch, newsGet } from '../libs/news/http.js'
import { parseMalArticle } from '../libs/news/malPage.js'
import { crawlDelayMs, robotsAllows } from '../libs/news/robots.js'
import { parseFeed } from '../libs/news/rss.js'
import { onHost } from '../libs/news/url.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import { knownNewsUrls } from '../repositories/news/signals.js'
import type { ScrapingTask } from '../types/index.js'
import type { FeedEntry, FeedState, MalRef, NewsFeed } from '../types/news.js'

const ROBOTS_TTL_MS = 24 * 3600_000
const PAGE_DELAY_MS = 3000
const MAX_PAGES = 25

export interface RawFeed {
  feed: NewsFeed
  entries: (FeedEntry & { refs: MalRef[]; enriched: boolean })[]
  state: FeedState
}

export interface NewsDeps {
  fetch?: Fetch
  sleep?: (ms: number) => Promise<unknown>
  known?: (urls: string[]) => Promise<Set<string>>
  now?: () => number
}

const kindOf = (error: unknown) =>
  error instanceof FetchError ? error.kind : 'network'

const isWall = (error: unknown) =>
  kindOf(error) === 'blocked' || kindOf(error) === 'auth'

const robotsFor = async (
  feed: NewsFeed,
  cached: FeedState['robots'],
  deps: NewsDeps
): Promise<NonNullable<FeedState['robots']>> => {
  const now = (deps.now ?? Date.now)()
  if (cached && now - cached.fetchedAt < ROBOTS_TTL_MS) return cached
  try {
    const url = new URL('/robots.txt', feed.url).toString()
    const res = await newsGet(url, { source: feed.url, fetch: deps.fetch })
    return { fetchedAt: now, body: res.text.slice(0, 20_000) }
  } catch (error) {
    // Sin robots.txt no hay restricciones; cualquier otro fallo frena la tarea.
    if (kindOf(error) === 'not_found') return { fetchedAt: now, body: '' }
    throw error
  }
}

/** Añade ids y cuerpo de la página. `false` = reintentar en otra corrida. */
const readPages = async (
  raw: RawFeed,
  robots: string,
  deps: NewsDeps
): Promise<boolean> => {
  const known = await (deps.known ?? knownNewsUrls)(
    raw.entries.map((e) => e.url)
  )
  const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms))
  const delay = Math.max(PAGE_DELAY_MS, crawlDelayMs(robots))
  const pending = new Set<string>()
  let pages = 0
  let stopped = false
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
    }
  }
  raw.entries = raw.entries.filter((e) => !pending.has(e.url))
  return pending.size === 0
}

export const fetchNewsFeed = async (
  task: ScrapingTask,
  _proxy?: unknown,
  deps: NewsDeps = {}
): Promise<RawFeed | null> => {
  const payload = (task.payload ?? {}) as FeedState & { feed?: string }
  const feed = newsFeed(payload.feed ?? '')
  if (!feed?.enabled || !onHost(feed.url, feed.url)) return null
  try {
    const robots = await robotsFor(feed, payload.robots, deps)
    if (!robotsAllows(robots.body, feed.url))
      throw new SkippedTaskError('robots:disallowed')
    const res = await newsGet(feed.url, {
      source: feed.url,
      etag: payload.etag,
      lastModified: payload.lastModified,
      fetch: deps.fetch,
    })
    const state: FeedState = {
      etag: res.status === 304 ? payload.etag : res.etag,
      lastModified:
        res.status === 304 ? payload.lastModified : res.lastModified,
      robots,
    }
    const entries =
      res.status === 304
        ? []
        : parseFeed(res.text, feed).map((e) => ({
            ...e,
            refs: [],
            enriched: false,
          }))
    const raw: RawFeed = { feed, entries, state }
    if (feed.articlePages && !(await readPages(raw, robots.body, deps))) {
      // Sin validadores, la próxima corrida vuelve a ver lo que faltó.
      state.etag = ''
      state.lastModified = ''
    }
    return raw
  } catch (error) {
    if (isWall(error)) throw new SkippedTaskError('blocked:source')
    throw error
  }
}
