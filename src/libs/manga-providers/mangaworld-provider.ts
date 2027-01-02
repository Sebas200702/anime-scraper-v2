import {
  CHAPTER_PATH,
  MANGAWORLD_ORIGIN,
  SERIES_PATH,
  parseMangaWorldChapters,
  parseMangaWorldImages,
  parseMangaWorldSearchHits,
} from './mangaworld-parsers.js'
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

export const MANGAWORLD_ID = 'mangaworld'
const LANGUAGE = 'it'
const MAX_SEARCH_TITLES = 3

export interface MangaWorldProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/** MangaWorld (it): HTML search, chapter list and `reader-page` CDN images. */
export class MangaWorldProvider implements MangaSourceProvider {
  readonly id = MANGAWORLD_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: MangaWorldProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('MANGAWORLD')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({ ...options, id: MANGAWORLD_ID })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams({ keyword: title })
        const html = await this.client.text(
          `${MANGAWORLD_ORIGIN}/archive?${query}`
        )
        const match = pickMangaMatch(
          parseMangaWorldSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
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
      if (!this.enabled || !languages.includes(LANGUAGE)) return []
      if (!SERIES_PATH.test(series.ref)) return []
      const html = await this.client.text(`${MANGAWORLD_ORIGIN}${series.ref}`)
      return parseMangaWorldChapters(html, series.ref).map(
        ({ ref, number }) => ({
          language: LANGUAGE,
          number,
          ref,
        })
      )
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(
        `${MANGAWORLD_ORIGIN}${ref}?style=list`
      )
      const pages = parseMangaWorldImages(html).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${MANGAWORLD_ORIGIN}/` } }
    })
  }
}
