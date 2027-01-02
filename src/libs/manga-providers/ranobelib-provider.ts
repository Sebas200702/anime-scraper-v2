import { createImpitFetch } from './impit-fetch.js'
import {
  SLUG_URL,
  parseMangaLibChapterRef,
  parseMangaLibChapters,
  parseMangaLibSearchHits,
} from './mangalib-parsers.js'
import {
  RANOBELIB_API,
  RANOBELIB_SITE,
  parseRanobeLibText,
} from './ranobelib-parsers.js'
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

export const RANOBELIB_ID = 'ranobelib'
const LANGUAGE = 'ru'
const MAX_SEARCH_TITLES = 3

export interface RanobeLibProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * RanobeLib (ru): light novel / web novel text provider backed by the cdnlibs
 * JSON API (`site_id[]=3`). Serves `contentFormat: 'text'` exclusively so it
 * never mixes with visual manga/manhwa chapters.
 */
export class RanobeLibProvider implements MangaSourceProvider {
  readonly id = RANOBELIB_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: RanobeLibProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('RANOBELIB')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: RANOBELIB_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        'site-id': '3',
        origin: RANOBELIB_SITE.slice(0, -1),
        referer: RANOBELIB_SITE,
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
        query.append('site_id[]', '3')
        const body = await this.client.json(`${RANOBELIB_API}/manga?${query}`)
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
        `${RANOBELIB_API}/manga/${encodeURIComponent(series.ref)}/chapters`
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
        `${RANOBELIB_API}/manga/${encodeURIComponent(parsed.slugUrl)}/chapter?${query}`
      )
      const text = parseRanobeLibText(body)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
