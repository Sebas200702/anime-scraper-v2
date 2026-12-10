import type { ScrapingTask } from 'types/index.js'
import { CONFIG } from '../config/config.js'
import { fetcher } from '../libs/fetcher.js'
import { FetchError } from '../libs/httpError.js'
import {
  MAL_EPISODES_PER_PAGE,
  countEpisodeRows,
} from '../libs/mal/episodeList.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import type { ProxyTarget } from '../libs/transport.js'

/** Hard stop: 200 pages = 20.000 episodes, far beyond any real anime. */
const MAX_PAGES = 200
/** Same IP, one request per second (the host gate budgets per task). */
const PAGE_PAUSE_MS = 1_000

export interface MalEpisodeTitlesRaw {
  animeId: number
  /** One HTML document per fetched page, in order. */
  pages: string[]
}

export interface MalEpisodeTitlesDeps {
  fetchPage?: (url: string) => Promise<string>
  pageSize?: number
  pauseMs?: number
}

const sleep = (ms: number) =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve()

/**
 * Episode list of an anime (`/anime/{id}/_/episode`): MAL HTML through the
 * proxy pool. Follows `?offset=100…` until a page has fewer rows than a full
 * page (or none).
 */
export const fetchMalEpisodeTitles = async (
  task: ScrapingTask,
  proxy?: ProxyTarget,
  deps: MalEpisodeTitlesDeps = {}
): Promise<MalEpisodeTitlesRaw> => {
  const { animeId } = task.payload as { animeId?: number }
  if (!animeId) throw new SkippedTaskError('missing:animeId')

  const pageSize = deps.pageSize ?? MAL_EPISODES_PER_PAGE
  const pauseMs = deps.pauseMs ?? PAGE_PAUSE_MS
  const fetchPage =
    deps.fetchPage ??
    (async (url: string) => {
      const response = await fetcher<string>({
        url,
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        },
        agent: proxy,
        timeoutMs: 20_000,
        isJson: false,
      })
      if (typeof response !== 'string' || response.length < 200) {
        throw new Error('MAL: respuesta HTML vacía o inesperada')
      }
      return response
    })

  const base = `${CONFIG.MAL_WEB_BASE}/anime/${animeId}/_/episode`
  const pages: string[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    if (page > 0) await sleep(pauseMs)
    const offset = page * pageSize
    let html: string
    try {
      html = await fetchPage(offset === 0 ? base : `${base}?offset=${offset}`)
    } catch (error) {
      // An anime without an episode page is not a failure.
      if (
        page === 0 &&
        error instanceof FetchError &&
        error.kind === 'not_found'
      )
        throw new SkippedTaskError('not_found')
      throw error
    }
    pages.push(html)
    if (countEpisodeRows(html) < pageSize) break
  }
  return { animeId, pages }
}
