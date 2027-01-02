import {
  CHAPTER_PATH,
  KOMIKU_API,
  KOMIKU_ORIGIN,
  SERIES_PATH,
  parseKomikuChapters,
  parseKomikuImages,
  parseKomikuSearchHits,
} from './komiku-parsers.js'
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

export const KOMIKU_ID = 'komiku'
const LANGUAGE = 'id'
const MAX_SEARCH_TITLES = 3

export interface KomikuProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/** Komiku (id): HTML search (`api.komiku.org`), series chapters and reader images. */
export class KomikuProvider implements MangaSourceProvider {
  readonly id = KOMIKU_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: KomikuProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('KOMIKU')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({ ...options, id: KOMIKU_ID })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams({ post_type: 'manga', s: title })
        const html = await this.client.text(`${KOMIKU_API}/?${query}`)
        const match = pickMangaMatch(parseKomikuSearchHits(html), lookup.titles, {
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
      if (!this.enabled || !languages.includes(LANGUAGE)) return []
      if (!SERIES_PATH.test(series.ref)) return []
      const html = await this.client.text(`${KOMIKU_ORIGIN}${series.ref}`)
      return parseKomikuChapters(html).map(({ ref, number }) => ({
        language: LANGUAGE,
        number,
        ref,
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${KOMIKU_ORIGIN}${ref}`)
      const pages = parseKomikuImages(html).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${KOMIKU_ORIGIN}/` } }
    })
  }
}
