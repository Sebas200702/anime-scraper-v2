import { createImpitFetch } from './impit-fetch.js'
import { isNovelMediaType } from './media-format.js'
import {
  CHAPTER_REF,
  NOVEL_CHAPTER_REF,
  NOVEL_SERIES_REF,
  OLYMPUS_ORIGIN,
  SERIES_SLUG,
  type OlympusCatalogHit,
  parseOlympusCatalog,
  parseOlympusChapters,
  parseOlympusLastPage,
  parseOlympusNovelText,
  parseOlympusPages,
} from './olympus-parsers.js'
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

export const OLYMPUS_ID = 'olympus'
const LANGUAGE = 'es'
const MAX_SEARCH_TITLES = 3
const CATALOG_TTL_MS = 30 * 60 * 1000

export interface OlympusProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Olympus (es): Nuxt JSON API on olympusxyz.com (redirected from
 * olympusbiblioteca.com). Uses `/api/series/list` for title matching,
 * `/api/series/{slug}/chapters` for paginated chapters, and
 * `/api/capitulo/{slug}/{number}?type=comic` for page images.
 */
export class OlympusProvider implements MangaSourceProvider {
  readonly id = OLYMPUS_ID
  readonly contentFormat = 'images' as const
  readonly supportedMediaKinds = ['comic', 'novel'] as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient
  private catalogCache?: {
    readonly at: number
    readonly comics: readonly OlympusCatalogHit[]
    readonly novels: readonly OlympusCatalogHit[]
  }

  constructor(options: OlympusProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('OLYMPUS')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: OLYMPUS_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
    })
  }

  private async getCatalog(): Promise<{
    readonly comics: readonly OlympusCatalogHit[]
    readonly novels: readonly OlympusCatalogHit[]
  }> {
    const now = Date.now()
    if (
      this.catalogCache !== undefined &&
      now - this.catalogCache.at < CATALOG_TTL_MS
    ) {
      return this.catalogCache
    }
    const body = await this.client.json(`${OLYMPUS_ORIGIN}/api/series/list`, {
      headers: { Accept: 'application/json' },
    })
    const comics = parseOlympusCatalog(body, 'comic')
    const novels = parseOlympusCatalog(body, 'novel')
    if (comics.length > 0 || novels.length > 0) {
      this.catalogCache = { at: now, comics, novels }
    }
    return { comics, novels }
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      const titles = selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })
      if (titles.length === 0) return undefined
      const catalog = await this.getCatalog()
      const wantNovel = isNovelMediaType(lookup.type)
      const match = pickMangaMatch(
        wantNovel ? catalog.novels : catalog.comics,
        titles,
        {
          year: lookup.year,
          type: lookup.type,
        }
      )
      if (!match || !SERIES_SLUG.test(match.ref)) return undefined
      return wantNovel ? { ref: `novel:${match.ref}`, title: match.title } : match
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!this.enabled || !languages.includes(LANGUAGE)) return []
      const novelMatch = NOVEL_SERIES_REF.exec(series.ref)
      const isNovel = novelMatch !== null
      const slug = novelMatch?.[1] ?? series.ref
      if (!isNovel && !SERIES_SLUG.test(slug)) return []
      const apiType = isNovel ? 'novel' : 'comic'
      const refPrefix = isNovel ? 'novel:' : ''
      const firstBody = await this.client.json(
        `${OLYMPUS_ORIGIN}/api/series/${encodeURIComponent(slug)}/chapters?page=1&direction=asc&type=${apiType}`,
        { headers: { Accept: 'application/json' } }
      )
      const collected = [
        ...parseOlympusChapters(firstBody, slug, refPrefix),
      ]
      const lastPage = parseOlympusLastPage(firstBody)
      for (let page = 2; page <= lastPage; page += 1) {
        const body = await this.client.json(
          `${OLYMPUS_ORIGIN}/api/series/${encodeURIComponent(slug)}/chapters?page=${page}&direction=asc&type=${apiType}`,
          { headers: { Accept: 'application/json' } }
        )
        collected.push(...parseOlympusChapters(body, slug, refPrefix))
      }
      return collected.map(({ ref, number, groupName }) => ({
        language: LANGUAGE,
        number,
        ref,
        ...(groupName === undefined ? {} : { groupName }),
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const novelMatch = NOVEL_CHAPTER_REF.exec(ref)
      if (novelMatch !== null) {
        const [, slug, chapterSegment] = novelMatch
        if (slug === undefined || chapterSegment === undefined) return undefined
        const body = await this.client.json(
          `${OLYMPUS_ORIGIN}/api/capitulo/${encodeURIComponent(slug)}/${chapterSegment}?type=novel`,
          { headers: { Accept: 'application/json' } }
        )
        const text = parseOlympusNovelText(body)
        if (text.length === 0) return undefined
        return { format: 'text', pages: [], text }
      }
      const match = CHAPTER_REF.exec(ref)
      const [, slug, chapterSegment] = match ?? []
      if (slug === undefined || chapterSegment === undefined) return undefined
      const body = await this.client.json(
        `${OLYMPUS_ORIGIN}/api/capitulo/${encodeURIComponent(slug)}/${chapterSegment}?type=comic`,
        { headers: { Accept: 'application/json' } }
      )
      const pages = parseOlympusPages(body).map((url) => ({ url }))
      if (pages.length === 0) return undefined
      return { pages, headers: { Referer: `${OLYMPUS_ORIGIN}/` } }
    })
  }
}
