import { createImpitFetch } from './impit-fetch.js'
import {
  SAFE_MADARA_PATH,
  parseMadaraChapters,
  parseMadaraNovelText,
  parseMadaraSearchHits,
} from './madara-novel-parsers.js'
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

const MAX_SEARCH_TITLES = 3

export interface MadaraNovelSiteConfig {
  readonly id: string
  readonly language: string
  readonly origin: string
  readonly envKey: string
}

export interface MadaraNovelProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

export const MADARA_NOVEL_SITES: readonly MadaraNovelSiteConfig[] = [
  {
    id: 'tunovelaligera',
    language: 'es',
    origin: 'https://tunovelaligera.com',
    envKey: 'TUNOVELALIGERA',
  },
  {
    id: 'wbnovel',
    language: 'id',
    origin: 'https://wbnovel.com',
    envKey: 'WBNOVEL',
  },
  // Vanovel disabled: HTTP 403 on chapter pages during live precision audit.
  {
    id: 'lightnovelheaven',
    language: 'en',
    origin: 'https://lightnovelheaven.com',
    envKey: 'LIGHTNOVELHEAVEN',
  },
  {
    id: 'turkcelightnovels',
    language: 'tr',
    origin: 'https://turkcelightnovels.com',
    envKey: 'TURKCELIGHTNOVELS',
  },
  {
    id: 'novellucky',
    language: 'th',
    origin: 'https://novel-lucky.com',
    envKey: 'NOVELLUCKY',
  },
] as const

const isSafePath = (value: string): boolean =>
  SAFE_MADARA_PATH.test(value) && !value.includes('..')

const withTrailingSlash = (path: string): string =>
  path.endsWith('/') ? path : `${path}/`

/**
 * Reusable Madara WordPress novel provider (`contentFormat: 'text'`).
 * Supports standard `ajax/chapters/` listings as well as HTML fallbacks
 * (`lcp_catlist` / series page links) and `.reading-content` prose extraction.
 */
export class MadaraNovelProvider implements MangaSourceProvider {
  readonly id: string
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly site: MadaraNovelSiteConfig
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(
    site: MadaraNovelSiteConfig,
    options: MadaraNovelProviderOptions = {}
  ) {
    this.site = {
      ...site,
      origin: site.origin.replace(/\/+$/, ''),
    }
    this.id = this.site.id
    this.enabled = options.enabled ?? isSourceEnabled(this.site.envKey)
    this.languages = this.enabled ? [this.site.language] : []
    this.client = new SiteClient({
      ...options,
      id: this.site.id,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${this.site.origin}/`,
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
          `${this.site.origin}/?s=${encodeURIComponent(title)}&post_type=wp-manga`
        )
        const match = pickMangaMatch(
          parseMadaraSearchHits(html, this.site.origin),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && isSafePath(match.ref)) return match
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!this.enabled || !languages.includes(this.site.language)) return []
      if (!isSafePath(series.ref)) return []
      const seriesPath = withTrailingSlash(series.ref)
      const seriesUrl = `${this.site.origin}${seriesPath}`

      const ajaxHtml = await this.client
        .text(`${seriesUrl}ajax/chapters/`, {
          method: 'POST',
          headers: {
            referer: seriesUrl,
            'x-requested-with': 'XMLHttpRequest',
          },
        })
        .catch(() => '')

      let parsed = parseMadaraChapters(ajaxHtml, this.site.origin)
      if (parsed.length === 0) {
        const pageHtml = await this.client.text(seriesUrl, {
          headers: { referer: `${this.site.origin}/` },
        })
        parsed = parseMadaraChapters(pageHtml, this.site.origin)
      }

      return parsed.map(({ ref, number, title }) => ({
        language: this.site.language,
        number,
        ref,
        ...(title !== undefined ? { title } : {}),
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !isSafePath(ref)) return undefined
      const html = await this.client.text(`${this.site.origin}${ref}`, {
        headers: { referer: `${this.site.origin}/` },
      })
      const text = parseMadaraNovelText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}

export const createMadaraNovelProviders = (
  options: MadaraNovelProviderOptions = {}
): MadaraNovelProvider[] =>
  MADARA_NOVEL_SITES.map((site) => new MadaraNovelProvider(site, options))
