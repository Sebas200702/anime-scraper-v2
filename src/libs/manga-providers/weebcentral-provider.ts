import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import type { MinIntervalGate } from './http.js'
import { createMemoryStore } from './kv-store.js'
import type { KeyValueStore } from './kv-store.js'
import { guardProvider } from './run-provider.js'
import { SiteClient, isSourceEnabled } from './site-client.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'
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
  readonly enabled?: boolean
  readonly store?: KeyValueStore
  readonly intervalMs?: number
}

/** WeebCentral: English, HTMX endpoints that return HTML fragments. */
export class WeebCentralProvider implements MangaSourceProvider {
  readonly id = WEEBCENTRAL_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient
  private readonly gate: MinIntervalGate | undefined

  constructor(options: WeebCentralProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('WEEBCENTRAL')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.gate = options.gate
    this.client = new SiteClient({
      id: WEEBCENTRAL_ID,
      fetchImpl: options.fetchImpl,
      store:
        options.store ?? (options.fetchImpl ? createMemoryStore() : undefined),
      intervalMs:
        options.intervalMs ??
        (options.gate ? 0 : WEEBCENTRAL_MIN_INTERVAL_MS),
      headers: { 'hx-request': 'true' },
    })
  }

  private async get(path: string): Promise<string> {
    if (this.gate !== undefined) await this.gate.wait()
    return this.client.text(`${ORIGIN}${path}`)
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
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
        const match = pickMangaMatch(candidates, lookup.titles, {
          year: lookup.year,
          type: lookup.type,
        })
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
      if (!this.enabled || !languages.includes(LANGUAGE) || !ULID.test(series.ref))
        return []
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
      if (!this.enabled || !ULID.test(ref)) return undefined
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
