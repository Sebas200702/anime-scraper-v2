import {
  CHAPTER_PATH,
  MANGAPILL_ORIGIN,
  SERIES_PATH,
  parseChapters,
  parseImages,
  parseSearchHits,
} from './mangapill-parsers.js'
import { guardProvider } from './run-provider.js'
import {
  SiteClient,
  type SiteClientOptions,
  isSourceEnabled,
} from './site-client.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const MANGAPILL_ID = 'mangapill'
const MAX_SEARCH_TITLES = 3

export interface MangaPillProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/** MangaPill (en): HTML search, series chapter links, `js-page` images (Referer required). */
export class MangaPillProvider implements MangaSourceProvider {
  readonly id = MANGAPILL_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: MangaPillProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('MANGAPILL')
    this.languages = this.enabled ? ['en'] : []
    this.client = new SiteClient({ ...options, id: MANGAPILL_ID })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams({ q: title })
        const html = await this.client.text(
          `${MANGAPILL_ORIGIN}/search?${query}`
        )
        const match = pickMangaMatch(parseSearchHits(html), lookup.titles, {
          year: lookup.year,
          type: lookup.type,
        })
        if (match && SERIES_PATH.test(match.ref)) return match
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!this.enabled || !languages.includes('en')) return []
      if (!SERIES_PATH.test(series.ref)) return []
      const html = await this.client.text(`${MANGAPILL_ORIGIN}${series.ref}`)
      return parseChapters(html).map(({ path, number }) => ({
        language: 'en',
        number,
        ref: path,
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${MANGAPILL_ORIGIN}${ref}`)
      const pages = [...new Set(parseImages(html))].map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${MANGAPILL_ORIGIN}/` } }
    })
  }
}
