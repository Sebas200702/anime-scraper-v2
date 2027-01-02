import { createProviderFetch } from '../video-providers/provider-proxy.js'
import { BROWSER_USER_AGENT } from './constants.js'
import { MinIntervalGate, fetchText } from './http.js'
import {
  NOVELCOOL_MAX_BATCHES,
  NOVELCOOL_MAX_SEARCH_TITLES,
  NOVELCOOL_MIN_INTERVAL_MS,
  novelCoolOrigin,
} from './novelcool-constants.js'
import {
  parseBatchCount,
  parseReaderImages,
  parseSearchHits,
} from './novelcool-parsers.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'

const SERIES_PATH = /^\/novel\/[^\s"<>?#]+\.html$/

export const isSeriesPath = (path: string): boolean => SERIES_PATH.test(path)

export interface NovelCoolClientOptions {
  readonly fetchImpl?: typeof fetch
  readonly intervalMs?: number
}

/** HTTP + search against the NovelCool language hosts, spaced per host. */
export class NovelCoolClient {
  private readonly fetchImpl: typeof fetch
  private readonly intervalMs: number
  private readonly gates = new Map<string, MinIntervalGate>()

  constructor(options: NovelCoolClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? createProviderFetch()
    this.intervalMs = options.intervalMs ?? NOVELCOOL_MIN_INTERVAL_MS
  }

  async get(subdomain: string, path: string): Promise<string> {
    let gate = this.gates.get(subdomain)
    if (gate === undefined) {
      gate = new MinIntervalGate(this.intervalMs)
      this.gates.set(subdomain, gate)
    }
    await gate.wait()
    return fetchText(`${novelCoolOrigin(subdomain)}${path}`, {
      fetchImpl: this.fetchImpl,
      headers: { 'user-agent': BROWSER_USER_AGENT },
    })
  }

  /** Exact-title manga match on one language host. */
  async findSeries(
    subdomain: string,
    titles: readonly string[]
  ): Promise<{ ref: string; title: string } | undefined> {
    for (const title of selectSearchTitles(titles, {
      max: NOVELCOOL_MAX_SEARCH_TITLES,
      latinOnly: true,
    })) {
      const html = await this.get(
        subdomain,
        `/search/?${new URLSearchParams({ name: title })}`
      )
      const match = pickMangaMatch(parseSearchHits(html), titles)
      if (match !== undefined && isSeriesPath(match.ref)) return match
    }
    return undefined
  }

  /** All reader images of a chapter, 10 per request, in page order. */
  async readChapterImages(subdomain: string, path: string): Promise<string[]> {
    const first = await this.get(subdomain, `${path}-10-1.html`)
    const urls = parseReaderImages(first)
    const batches = Math.min(parseBatchCount(first), NOVELCOOL_MAX_BATCHES)
    const remaining: number[] = []
    for (let batch = 2; batch <= batches; batch += 1) remaining.push(batch)
    const concurrency = 2
    for (let i = 0; i < remaining.length; i += concurrency) {
      const chunk = remaining.slice(i, i + concurrency)
      const pages = await Promise.all(
        chunk.map((batch) => this.get(subdomain, `${path}-10-${batch}.html`))
      )
      for (const html of pages) urls.push(...parseReaderImages(html))
    }
    return [...new Set(urls)]
  }
}
