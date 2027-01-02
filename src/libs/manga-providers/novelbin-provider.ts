import { createImpitFetch } from './impit-fetch.js'
import {
  NOVELBIN_ANDROID_UA,
  NOVELBIN_CHAPTER_REF,
  NOVELBIN_SITE,
  NOVELBIN_SLUG,
  parseNovelBinChapters,
  parseNovelBinSearchHits,
  parseNovelBinText,
} from './novelbin-parsers.js'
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

export const NOVELBIN_ID = 'novelbin'
const LANGUAGE = 'en'
const MAX_SEARCH_TITLES = 3

export interface NovelBinProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * NovelBin (en): English light novel / web novel text provider.
 * Uses `impit` with an Android Chrome User-Agent to bypass basic bot gating
 * and fetches the full chapter list via `/ajax/chapter-archive`.
 */
export class NovelBinProvider implements MangaSourceProvider {
  readonly id = NOVELBIN_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: NovelBinProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('NOVELBIN')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: NOVELBIN_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        'user-agent': NOVELBIN_ANDROID_UA,
        referer: `${NOVELBIN_SITE}/`,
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
        const html = await this.client.text(
          `${NOVELBIN_SITE}/search?keyword=${encodeURIComponent(title)}`
        )
        const match = pickMangaMatch(
          parseNovelBinSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && NOVELBIN_SLUG.test(match.ref)) return match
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
      if (!NOVELBIN_SLUG.test(series.ref)) return []
      const html = await this.client.text(
        `${NOVELBIN_SITE}/ajax/chapter-archive?novelId=${encodeURIComponent(series.ref)}`,
        {
          headers: {
            referer: `${NOVELBIN_SITE}/b/${encodeURIComponent(series.ref)}`,
          },
        }
      )
      return parseNovelBinChapters(html, series.ref).map(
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
      const match = NOVELBIN_CHAPTER_REF.exec(ref)
      const [, slug, chSlug] = match ?? []
      if (slug === undefined || chSlug === undefined) return undefined
      const html = await this.client.text(
        `${NOVELBIN_SITE}/b/${encodeURIComponent(slug)}/${encodeURIComponent(chSlug)}`,
        {
          headers: {
            referer: `${NOVELBIN_SITE}/b/${encodeURIComponent(slug)}`,
          },
        }
      )
      const text = parseNovelBinText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
