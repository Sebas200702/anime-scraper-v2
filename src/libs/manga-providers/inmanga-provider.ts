import {
  CHAPTER_REF,
  INMANGA_ORIGIN,
  SERIES_REF,
  parseChapterList,
  parsePageIds,
  parseSearchHits,
} from './inmanga-parsers.js'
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

export const INMANGA_ID = 'inmanga'
const CDN = 'https://cdn1.intomanga.com/i/m'
const MAX_SEARCH_TITLES = 3

export interface InMangaProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/** InManga (es): POST search, JSON chapter list, page ids mapped onto the CDN. */
export class InMangaProvider implements MangaSourceProvider {
  readonly id = INMANGA_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: InMangaProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('INMANGA')
    this.languages = this.enabled ? ['es'] : []
    this.client = new SiteClient({ ...options, id: INMANGA_ID })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const body = new URLSearchParams({
          'filter[generes][]': '-1',
          'filter[queryString]': title,
          'filter[skip]': '0',
          'filter[take]': '10',
          'filter[sortby]': '1',
          'filter[broadcastStatus]': '0',
          'filter[onlyFavorites]': 'false',
        })
        const html = await this.client.text(
          `${INMANGA_ORIGIN}/manga/getMangasConsultResult`,
          {
            method: 'POST',
            body: body.toString(),
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'x-requested-with': 'XMLHttpRequest',
            },
          }
        )
        const match = pickMangaMatch(parseSearchHits(html), lookup.titles, {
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
      if (!this.enabled || !languages.includes('es')) return []
      if (!SERIES_REF.test(series.ref)) return []
      const body = await this.client.json(
        `${INMANGA_ORIGIN}/chapter/getall?mangaIdentification=${series.ref}`
      )
      return parseChapterList(body).map(({ id, number, pageCount }) => ({
        language: 'es',
        number,
        ref: `${series.ref.toLowerCase()}:${id}`,
        ...(pageCount === undefined ? {} : { pageCount }),
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      const match = this.enabled ? CHAPTER_REF.exec(ref) : null
      const [, mangaId, chapterId] = match ?? []
      if (mangaId === undefined || chapterId === undefined) return undefined
      const html = await this.client.text(
        `${INMANGA_ORIGIN}/chapter/chapterIndexControls?identification=${chapterId}`
      )
      const pages = parsePageIds(html).map((pageId) => ({
        url: `${CDN}/${mangaId}/c/${chapterId}/o/${pageId}.jpg`,
      }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${INMANGA_ORIGIN}/` } }
    })
  }
}
