import {
  ANIMESAMA_ORIGIN,
  ANIMESAMA_SCAN_API,
  SERIES_SLUG,
  decodeAnimeSamaChapterRef,
  parseAnimeSamaChapters,
  parseAnimeSamaPages,
  parseAnimeSamaScanPaths,
  parseAnimeSamaScanTitle,
  parseAnimeSamaSearchHits,
} from './animesama-parsers.js'
import { createImpitFetch } from './impit-fetch.js'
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

export const ANIMESAMA_ID = 'animesama'
const LANGUAGE = 'fr'
const MAX_SEARCH_TITLES = 3

export interface AnimeSamaProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Anime-Sama (fr): catalogue HTML search (`type[]=Scans`), series scan path
 * discovery (`panneauScan`), `/s2/scans/get_nb_chap_et_img.php` chapter/page
 * count JSON, and direct `/s2/scans/<oeuvre>/<chapter>/<page>.jpg` images.
 */
export class AnimeSamaProvider implements MangaSourceProvider {
  readonly id = ANIMESAMA_ID
  readonly contentFormat = 'images' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: AnimeSamaProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('ANIMESAMA')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: ANIMESAMA_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${ANIMESAMA_ORIGIN}/`,
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams({ search: title })
        query.append('type[]', 'Scans')
        const html = await this.client.text(
          `${ANIMESAMA_ORIGIN}/catalogue/?${query}`
        )
        const match = pickMangaMatch(
          parseAnimeSamaSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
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

      const seriesHtml = await this.client.text(
        `${ANIMESAMA_ORIGIN}/catalogue/${encodeURIComponent(series.ref)}/`
      )
      const scanPath = parseAnimeSamaScanPaths(seriesHtml)[0]
      if (!scanPath) return []

      const scanHtml = await this.client.text(
        `${ANIMESAMA_ORIGIN}/catalogue/${encodeURIComponent(series.ref)}/${scanPath}/`
      )
      const oeuvre = parseAnimeSamaScanTitle(scanHtml)
      if (!oeuvre) return []

      const query = new URLSearchParams({ oeuvre })
      const body = await this.client.json(`${ANIMESAMA_SCAN_API}?${query}`)
      return parseAnimeSamaChapters(body, oeuvre).map(
        ({ ref, number, pageCount }) => ({
          language: LANGUAGE,
          number,
          ref,
          pageCount,
        })
      )
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const decoded = decodeAnimeSamaChapterRef(ref)
      if (!decoded) return undefined

      const query = new URLSearchParams({ oeuvre: decoded.oeuvre })
      const body = await this.client.json(`${ANIMESAMA_SCAN_API}?${query}`)
      const pages = parseAnimeSamaPages(body, decoded.oeuvre, decoded.chapter).map(
        (url) => ({ url })
      )
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${ANIMESAMA_ORIGIN}/` } }
    })
  }
}
