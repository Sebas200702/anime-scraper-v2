import { createImpitFetch } from './impit-fetch.js'
import {
  NOVELMANIA_CHAPTER_REF,
  NOVELMANIA_SITE,
  NOVELMANIA_SLUG,
  parseNovelManiaChapters,
  parseNovelManiaSearchHits,
  parseNovelManiaText,
} from './novelmania-parsers.js'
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

export const NOVELMANIA_ID = 'novelmania'
const LANGUAGE = 'pt-BR'
const MAX_SEARCH_TITLES = 3
const CHAPTERS_PAGE_SIZE = 20
const MAX_CHAPTER_PAGES = 25

export interface NovelManiaProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * NovelMania (pt-BR): Portuguese light novel / web novel text provider.
 * Uses `/api/novels` for search and chapter pagination, and SSR chapter HTML
 * for prose extraction (`contentFormat: 'text'`).
 */
export class NovelManiaProvider implements MangaSourceProvider {
  readonly id = NOVELMANIA_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: NovelManiaProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('NOVELMANIA')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: NOVELMANIA_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${NOVELMANIA_SITE}/`,
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      const allowAdult = lookup.isAdult === true
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const body = await this.client.json(
          `${NOVELMANIA_SITE}/api/novels?q=${encodeURIComponent(title)}`,
          { headers: { Accept: 'application/json' } }
        )
        const match = pickMangaMatch(
          parseNovelManiaSearchHits(body, allowAdult),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && NOVELMANIA_SLUG.test(match.ref)) return match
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
      if (!NOVELMANIA_SLUG.test(series.ref)) return []

      const seen = new Set<string>()
      const chapters: RawMangaChapter[] = []
      for (let page = 1; page <= MAX_CHAPTER_PAGES; page += 1) {
        const body = await this.client.json(
          `${NOVELMANIA_SITE}/api/novels/${encodeURIComponent(series.ref)}/chapters?page=${page}`,
          { headers: { Accept: 'application/json' } }
        )
        const rawItems =
          body !== null &&
          typeof body === 'object' &&
          'data' in body &&
          Array.isArray(body.data)
            ? body.data.length
            : 0
        const parsed = parseNovelManiaChapters(body, series.ref)
        for (const ch of parsed) {
          if (seen.has(ch.ref)) continue
          seen.add(ch.ref)
          chapters.push({
            language: LANGUAGE,
            number: ch.number,
            ref: ch.ref,
            ...(ch.title !== undefined ? { title: ch.title } : {}),
          })
        }
        if (rawItems < CHAPTERS_PAGE_SIZE) break
      }
      return chapters
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const match = NOVELMANIA_CHAPTER_REF.exec(ref)
      const [, slug, chSlug] = match ?? []
      if (slug === undefined || chSlug === undefined) return undefined
      const html = await this.client.text(
        `${NOVELMANIA_SITE}/novels/${encodeURIComponent(slug)}/capitulos/${encodeURIComponent(chSlug)}`
      )
      const text = parseNovelManiaText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
