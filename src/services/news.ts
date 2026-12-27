/**
 * Lectura de un feed de noticias: una petición condicional por corrida y, solo
 * donde la fuente lo permite, la página de cada artículo nuevo, espaciada
 * y con robots.txt. Un bloqueo o challenge no se reintenta ni se rodea.
 */
import { newsReady } from '../libs/news/enabled.js'
import { newsFeed } from '../libs/news/feeds.js'
import { type Fetch, newsGet } from '../libs/news/http.js'
import { type PageDeps, isWall, kindOf, readPages } from '../libs/news/pages.js'
import { crawlDelayMs, robotsAllows } from '../libs/news/robots.js'
import { parseFeed } from '../libs/news/rss.js'
import { onHost } from '../libs/news/url.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import { READER, processNewsFeed } from '../processors/news.js'
import { newsRepository } from '../repositories/news.js'
import type { ScrapingTask } from '../types/index.js'
import type { FeedEntry, FeedState, MalRef, NewsFeed } from '../types/news.js'

const ROBOTS_TTL_MS = 24 * 3600_000
const MAX_CRAWL_DELAY_MS = 30_000

export interface RawFeed {
  feed: NewsFeed
  entries: (FeedEntry & { refs: MalRef[]; enriched: boolean })[]
  state: FeedState
}

export interface NewsDeps extends PageDeps {
  now?: () => number
  ready?: () => Promise<boolean>
  /** Guarda lo ya leído antes de fallar la tarea. */
  save?: (raw: RawFeed, task: ScrapingTask) => Promise<unknown>
}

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

const savePartial = (raw: RawFeed, task: ScrapingTask) =>
  newsRepository.saveNewsFeed([processNewsFeed(raw, task)!])

export const fetchNewsFeed = async (
  task: ScrapingTask,
  _proxy?: unknown,
  deps: NewsDeps = {}
): Promise<RawFeed | null> => {
  if (!(await (deps.ready ?? newsReady)())) return null
  const payload = (task.payload ?? {}) as FeedState & { feed?: string }
  const feed = newsFeed(payload.feed ?? '')
  if (!feed?.enabled || !onHost(feed.url, feed.url)) return null
  try {
    const robots = await robotsFor(feed, payload.robots, deps)
    const delay = crawlDelayMs(robots.body)
    if (delay > MAX_CRAWL_DELAY_MS) {
      console.log(`news: ${feed.id} saltada, Crawl-delay ${delay / 1000} s`)
      return null
    }
    if (!robotsAllows(robots.body, feed.url))
      throw new SkippedTaskError('robots:disallowed')
    // New rules need the text a 304 would hide.
    const seen = payload.reader === READER ? payload : {}
    const res = await newsGet(feed.url, {
      source: feed.url,
      etag: seen.etag,
      lastModified: seen.lastModified,
      fetch: deps.fetch,
    })
    const state: FeedState = {
      etag: res.status === 304 ? seen.etag : res.etag,
      lastModified: res.status === 304 ? seen.lastModified : res.lastModified,
      robots,
      reader: READER,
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
    if (!feed.articlePages) return raw
    const pages = await readPages(raw, robots.body, {
      known: (urls) => newsRepository.readUrls(urls, READER),
      ...deps,
    })
    if (!pages.complete) {
      // Sin validadores, la próxima corrida vuelve a ver lo que faltó.
      state.etag = ''
      state.lastModified = ''
    }
    // En el último intento se sigue sin lo que faltó: nada muere por una página.
    if (pages.retry && task.attempts < task.maxAttempts) {
      await (deps.save ?? savePartial)(raw, task)
      throw pages.retry
    }
    return raw
  } catch (error) {
    if (isWall(error)) throw new SkippedTaskError('blocked:source')
    throw error
  }
}
