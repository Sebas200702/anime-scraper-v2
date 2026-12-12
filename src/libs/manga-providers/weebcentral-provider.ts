import { createProviderFetch } from '../video-providers/provider-proxy.js'
import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { BROWSER_USER_AGENT } from './constants.js'
import { fetchText, MinIntervalGate } from './http.js'
import { guardProvider } from './run-provider.js'
import { pickMangaMatch } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const WEEBCENTRAL_ID = 'weebcentral'
const ORIGIN = 'https://weebcentral.com'
const LANGUAGE = 'en'
const MAX_SEARCH_TITLES = 3
/**
 * robots.txt asks for `Crawl-delay: 10`. A resolve is human-triggered and
 * issues two requests inside a 12 s provider budget, so requests are spaced
 * by this smaller interval instead of the full 10 s.
 */
export const WEEBCENTRAL_MIN_INTERVAL_MS = 2_000
const ULID = /^[0-9A-Z]{26}$/
const SEARCH_RESULT =
  /<a href="https?:\/\/weebcentral\.com\/series\/([0-9A-Z]{26})\/[^"]*"[^>]*>([^<]+)<\/a>/g
const CHAPTER_ITEM =
  /href="\/chapters\/([0-9A-Z]{26})"(?:(?!href="\/chapters\/)[\s\S])*?<span class="">([^<]*)<\/span>/g
const PAGE_IMAGE = /<img\s[^>]*?alt="Page \d+"[^>]*?>/g
const IMAGE_SRC = /\bsrc="(https?:\/\/[^"]+)"/

export interface WeebCentralProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly gate?: MinIntervalGate
}

/** WeebCentral: English, HTMX endpoints that return HTML fragments. */
export class WeebCentralProvider implements MangaSourceProvider {
  readonly id = WEEBCENTRAL_ID
  readonly languages = [LANGUAGE]
  private readonly fetchImpl: typeof fetch
  private readonly gate: MinIntervalGate

  constructor(options: WeebCentralProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? createProviderFetch()
    this.gate = options.gate ?? new MinIntervalGate(WEEBCENTRAL_MIN_INTERVAL_MS)
  }

  private async get(path: string): Promise<string> {
    await this.gate.wait()
    return fetchText(`${ORIGIN}${path}`, {
      fetchImpl: this.fetchImpl,
      headers: { 'user-agent': BROWSER_USER_AGENT, 'hx-request': 'true' },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      for (const title of lookup.titles.slice(0, MAX_SEARCH_TITLES)) {
        const query = new URLSearchParams({
          text: title,
          sort: 'Best Match',
          order: 'Descending',
          official: 'Any',
          display_mode: 'Full Display',
        })
        const html = await this.get(`/search/data?${query}`)
        const candidates = [...html.matchAll(SEARCH_RESULT)].map(
          ([, id, name]) => ({
            ref: id ?? '',
            title: decodeHtmlEntities(name ?? ''),
          })
        )
        const match = pickMangaMatch(candidates, lookup.titles)
        if (match) return match
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!languages.includes(LANGUAGE) || !ULID.test(series.ref)) return []
      const html = await this.get(`/series/${series.ref}/full-chapter-list`)
      return [...html.matchAll(CHAPTER_ITEM)].map(([, id, label]) => ({
        language: LANGUAGE,
        number: (label ?? '').trim(),
        ref: id ?? '',
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!ULID.test(ref)) return undefined
      const query = new URLSearchParams({
        is_prev: 'False',
        current_page: '1',
        reading_style: 'long_strip',
      })
      const html = await this.get(`/chapters/${ref}/images?${query}`)
      const pages = [...html.matchAll(PAGE_IMAGE)].flatMap(([tag]) => {
        const url = IMAGE_SRC.exec(tag)?.[1]
        return url === undefined ? [] : [{ url: decodeHtmlEntities(url) }]
      })
      return pages.length > 0 ? { pages } : undefined
    })
  }
}
