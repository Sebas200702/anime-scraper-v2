import { createImpitFetch } from './impit-fetch.js'
import {
  REWAYATCLUB_CHAPTER_REF,
  REWAYATCLUB_ORIGIN,
  REWAYATCLUB_SLUG,
  parseRewayatClubChapters,
  parseRewayatClubSearchHits,
  parseRewayatClubText,
} from './rewayatclub-parsers.js'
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

export const REWAYATCLUB_ID = 'rewayatclub'
const LANGUAGE = 'ar'
const MAX_SEARCH_TITLES = 3
const MAX_CHAPTER_PAGES = 10

export interface RewayatClubProviderOptions
  extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * RewayatClub (ar): Arabic light novel / web novel provider backed by the
 * public REST JSON API at `rewayat.club/api/`.
 */
export class RewayatClubProvider implements MangaSourceProvider {
  readonly id = REWAYATCLUB_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: RewayatClubProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('REWAYATCLUB')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: REWAYATCLUB_ID,
      intervalMs: options.intervalMs ?? 300,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${REWAYATCLUB_ORIGIN}/`,
        accept: 'application/json',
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
        const body = await this.client.json(
          `${REWAYATCLUB_ORIGIN}/api/novels/?search=${encodeURIComponent(title)}`
        )
        const match = pickMangaMatch(
          parseRewayatClubSearchHits(body),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && REWAYATCLUB_SLUG.test(match.ref)) return match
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
      if (!REWAYATCLUB_SLUG.test(series.ref)) return []
      const collected: RawMangaChapter[] = []
      const seen = new Set<string>()
      for (let page = 1; page <= MAX_CHAPTER_PAGES; page += 1) {
        const body = await this.client.json(
          `${REWAYATCLUB_ORIGIN}/api/chapters/${encodeURIComponent(series.ref)}/?page=${page}`
        )
        const parsed = parseRewayatClubChapters(body, series.ref)
        for (const ch of parsed) {
          if (seen.has(ch.ref)) continue
          seen.add(ch.ref)
          collected.push({
            language: LANGUAGE,
            number: ch.number,
            ref: ch.ref,
            ...(ch.title !== undefined ? { title: ch.title } : {}),
          })
        }
        const next = (body as { next?: unknown } | null)?.next
        if (typeof next !== 'string' || next === '') break
      }
      return collected
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const match = REWAYATCLUB_CHAPTER_REF.exec(ref)
      const [, slug, chapterNo] = match ?? []
      if (slug === undefined || chapterNo === undefined) return undefined
      const body = await this.client.json(
        `${REWAYATCLUB_ORIGIN}/api/chapters/${encodeURIComponent(slug)}/${chapterNo}/`
      )
      const text = parseRewayatClubText(body)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
