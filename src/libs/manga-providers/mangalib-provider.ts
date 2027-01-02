import {
  MANGALIB_API,
  MANGALIB_IMAGE_CDN,
  MANGALIB_SITE,
  SLUG_URL,
  parseMangaLibChapterRef,
  parseMangaLibChapters,
  parseMangaLibPages,
  parseMangaLibSearchHits,
} from './mangalib-parsers.js'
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

export const MANGALIB_ID = 'mangalib'
const LANGUAGE = 'ru'
const MAX_SEARCH_TITLES = 3

export interface MangaLibProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
  readonly imageCdn?: string
}

/** MangaLib (ru): public cdnlibs JSON API (search, chapters, pages). */
export class MangaLibProvider implements MangaSourceProvider {
  readonly id = MANGALIB_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly imageCdn: string
  private readonly client: SiteClient

  constructor(options: MangaLibProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('MANGALIB')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.imageCdn = options.imageCdn ?? MANGALIB_IMAGE_CDN
    this.client = new SiteClient({
      ...options,
      id: MANGALIB_ID,
      headers: {
        origin: MANGALIB_SITE.slice(0, -1),
        referer: MANGALIB_SITE,
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
      })) {
        const query = new URLSearchParams({ q: title })
        query.append('site_id[]', '1')
        const body = await this.client.json(`${MANGALIB_API}/manga?${query}`)
        const match = pickMangaMatch(parseMangaLibSearchHits(body), lookup.titles, {
          year: lookup.year,
          type: lookup.type,
        })
        if (match && SLUG_URL.test(match.ref)) return match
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
      if (!SLUG_URL.test(series.ref)) return []
      const body = await this.client.json(
        `${MANGALIB_API}/manga/${encodeURIComponent(series.ref)}/chapters`
      )
      return parseMangaLibChapters(body, series.ref).map(
        ({ number, ref, title, groupName }) => ({
          language: LANGUAGE,
          number,
          ref,
          ...(title !== undefined ? { title } : {}),
          ...(groupName !== undefined ? { groupName } : {}),
        })
      )
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const parsed = parseMangaLibChapterRef(ref)
      if (parsed === null) return undefined
      const query = new URLSearchParams({
        number: parsed.number,
        volume: parsed.volume,
      })
      if (parsed.branchId !== '') query.set('branch_id', parsed.branchId)
      const body = await this.client.json(
        `${MANGALIB_API}/manga/${encodeURIComponent(parsed.slugUrl)}/chapter?${query}`
      )
      const pages = parseMangaLibPages(body, this.imageCdn).map((url) => ({
        url,
      }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: MANGALIB_SITE } }
    })
  }
}
