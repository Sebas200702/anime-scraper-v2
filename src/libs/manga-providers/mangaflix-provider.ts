import {
  MANGAFLIX_API,
  MANGAFLIX_ORIGIN,
  OBJECT_ID,
  parseChapters,
  parseImages,
  parseSearchHits,
} from './mangaflix-parsers.js'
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

export const MANGAFLIX_ID = 'mangaflix'
const MAX_SEARCH_TITLES = 3

export interface MangaFlixProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/** MangaFlix (pt-BR): public JSON API (search, manga detail, chapter images). */
export class MangaFlixProvider implements MangaSourceProvider {
  readonly id = MANGAFLIX_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: MangaFlixProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('MANGAFLIX')
    this.languages = this.enabled ? ['pt-BR'] : []
    this.client = new SiteClient({ ...options, id: MANGAFLIX_ID })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams({ query: title })
        const body = await this.client.json(
          `${MANGAFLIX_API}/search/mangas?${query}`
        )
        const match = pickMangaMatch(parseSearchHits(body), lookup.titles, {
          year: lookup.year,
          type: lookup.type,
        })
        if (match && OBJECT_ID.test(match.ref)) return match
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!this.enabled || !languages.includes('pt-BR')) return []
      if (!OBJECT_ID.test(series.ref)) return []
      const body = await this.client.json(
        `${MANGAFLIX_API}/mangas/${series.ref}`
      )
      return parseChapters(body).map(({ id, number, title, pageCount }) => ({
        language: 'pt-BR',
        number,
        ref: id,
        ...(title === undefined ? {} : { title }),
        ...(pageCount === undefined ? {} : { pageCount }),
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !OBJECT_ID.test(ref)) return undefined
      const body = await this.client.json(`${MANGAFLIX_API}/chapters/${ref}`)
      const pages = parseImages(body).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${MANGAFLIX_ORIGIN}/` } }
    })
  }
}
