import {
  QUANBEN_CHAPTER_REF,
  QUANBEN_ORIGIN,
  QUANBEN_SLUG,
  parseQuanbenChapters,
  parseQuanbenSearchHits,
  parseQuanbenText,
} from './quanben-parsers.js'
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

export const QUANBEN_ID = 'quanben'
const LANGUAGE = 'zh-Hans'
const MAX_SEARCH_TITLES = 3

export interface QuanbenProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Quanben (zh-Hans): Simplified Chinese web/light novel text provider backed
 * by clean SSR HTML at `www.quanben.io`.
 */
export class QuanbenProvider implements MangaSourceProvider {
  readonly id = QUANBEN_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: QuanbenProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('QUANBEN')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: QUANBEN_ID,
      fetchImpl: options.fetchImpl ?? fetch,
      headers: {
        referer: `${QUANBEN_ORIGIN}/`,
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: false,
      })) {
        const html = await this.client.text(
          `${QUANBEN_ORIGIN}/index.php?c=book&a=search&keywords=${encodeURIComponent(title)}`
        )
        const match = pickMangaMatch(
          parseQuanbenSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && QUANBEN_SLUG.test(match.ref)) return match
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
      if (!QUANBEN_SLUG.test(series.ref)) return []
      const html = await this.client.text(
        `${QUANBEN_ORIGIN}/n/${encodeURIComponent(series.ref)}/list.html`
      )
      return parseQuanbenChapters(html, series.ref).map(
        ({ ref, number, title }) => ({
          language: LANGUAGE,
          number,
          ref,
          ...(title !== undefined ? { title } : {}),
        })
      )
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const match = QUANBEN_CHAPTER_REF.exec(ref)
      const [, slug, chapterId] = match ?? []
      if (slug === undefined || chapterId === undefined) return undefined
      const html = await this.client.text(
        `${QUANBEN_ORIGIN}/n/${encodeURIComponent(slug)}/${chapterId}.html`
      )
      const text = parseQuanbenText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
