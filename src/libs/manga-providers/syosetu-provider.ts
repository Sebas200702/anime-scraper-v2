import { guardProvider } from './run-provider.js'
import {
  SiteClient,
  type SiteClientOptions,
  isSourceEnabled,
} from './site-client.js'
import {
  MAX_SYOSETU_CHAPTERS,
  SYOSETU_API,
  SYOSETU_CHAPTER_REF,
  SYOSETU_READER,
  SYOSETU_SERIES_REF,
  parseSyosetuSearchHits,
  parseSyosetuText,
} from './syosetu-parsers.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const SYOSETU_ID = 'syosetu'
const LANGUAGE = 'ja'
const MAX_SEARCH_TITLES = 3
const NON_LATIN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

export interface SyosetuProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

const pickJapaneseTitlesFirst = (titles: readonly string[]): string[] => {
  const unique = selectSearchTitles(titles, { max: 12 })
  const jp = unique.filter((t) => NON_LATIN.test(t))
  const other = unique.filter((t) => !NON_LATIN.test(t))
  return [...jp, ...other].slice(0, MAX_SEARCH_TITLES)
}

/**
 * Syosetu / Shousetsuka ni Narou (ja): Japanese web novel / light novel text
 * provider backed by the official Syosetu JSON API (`api.syosetu.com`) and
 * `ncode.syosetu.com` reader HTML.
 */
export class SyosetuProvider implements MangaSourceProvider {
  readonly id = SYOSETU_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: SyosetuProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('SYOSETU')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: SYOSETU_ID,
      headers: {
        referer: `${SYOSETU_READER}/`,
        ...options.headers,
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of pickJapaneseTitlesFirst(lookup.titles)) {
        const query = new URLSearchParams({
          out: 'json',
          title: '1',
          lim: '10',
          word: title,
        })
        const body = await this.client.json(`${SYOSETU_API}?${query}`, {
          headers: { Accept: 'application/json' },
        })
        const match = pickMangaMatch(
          parseSyosetuSearchHits(body),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && SYOSETU_SERIES_REF.test(match.ref)) return match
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
      const match = SYOSETU_SERIES_REF.exec(series.ref)
      const [, ncode, countRaw] = match ?? []
      if (ncode === undefined || countRaw === undefined) return []
      const total = Math.min(
        Number.parseInt(countRaw, 10),
        MAX_SYOSETU_CHAPTERS
      )
      if (!Number.isFinite(total) || total < 1) return []
      const lower = ncode.toLowerCase()
      return Array.from({ length: total }, (_, idx) => {
        const number = String(idx + 1)
        return {
          language: LANGUAGE,
          number,
          ref: `${lower}:${number}`,
        }
      })
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled) return undefined
      const match = SYOSETU_CHAPTER_REF.exec(ref)
      const [, ncode, chapterNo] = match ?? []
      if (ncode === undefined || chapterNo === undefined) return undefined
      const html = await this.client.text(
        `${SYOSETU_READER}/${ncode.toLowerCase()}/${chapterNo}/`
      )
      const text = parseSyosetuText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
