import { guardProvider } from './run-provider.js'
import {
  CHAPTER_REF,
  SCANVF_ORIGIN,
  SERIES_SLUG,
  parseScanVfChapters,
  parseScanVfImages,
  parseScanVfSearchHits,
} from './scanvf-parsers.js'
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

export const SCANVF_ID = 'scanvf'
const LANGUAGE = 'fr'
const MAX_SEARCH_TITLES = 3

export interface ScanVfProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/** Scan-VF (fr): JSON autocomplete search, HTML chapter list and reader images. */
export class ScanVfProvider implements MangaSourceProvider {
  readonly id = SCANVF_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: ScanVfProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('SCANVF')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({ ...options, id: SCANVF_ID })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams({ query: title })
        const body = await this.client.json(`${SCANVF_ORIGIN}/search?${query}`)
        const match = pickMangaMatch(parseScanVfSearchHits(body), lookup.titles, {
          year: lookup.year,
          type: lookup.type,
        })
        if (match && SERIES_SLUG.test(match.ref)) return match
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
      if (!SERIES_SLUG.test(series.ref)) return []
      const html = await this.client.text(`${SCANVF_ORIGIN}/${series.ref}`)
      return parseScanVfChapters(html, series.ref).map(({ ref, number }) => ({
        language: LANGUAGE,
        number,
        ref,
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !CHAPTER_REF.test(ref)) return undefined
      const html = await this.client.text(`${SCANVF_ORIGIN}/${ref}`)
      const pages = parseScanVfImages(html).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${SCANVF_ORIGIN}/` } }
    })
  }
}
