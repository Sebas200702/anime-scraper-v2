import { createImpitFetch } from './impit-fetch.js'
import {
  KAKUYOMU_EPISODE_REF,
  KAKUYOMU_ORIGIN,
  KAKUYOMU_WORK_ID,
  parseKakuyomuChapters,
  parseKakuyomuSearchHits,
  parseKakuyomuText,
} from './kakuyomu-parsers.js'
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

export const KAKUYOMU_ID = 'kakuyomu'
const LANGUAGE = 'ja'
const MAX_SEARCH_TITLES = 3

export interface KakuyomuProviderOptions extends Omit<SiteClientOptions, 'id'> {
  readonly enabled?: boolean
}

/**
 * Kakuyomu (ja): Japanese web/light novel text provider backed by Kadokawa's
 * official public SSR catalog at `kakuyomu.jp`.
 */
export class KakuyomuProvider implements MangaSourceProvider {
  readonly id = KAKUYOMU_ID
  readonly contentFormat = 'text' as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: KakuyomuProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('KAKUYOMU')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      ...options,
      id: KAKUYOMU_ID,
      fetchImpl: options.fetchImpl ?? createImpitFetch(),
      headers: {
        referer: `${KAKUYOMU_ORIGIN}/`,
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
          `${KAKUYOMU_ORIGIN}/search?q=${encodeURIComponent(title)}`
        )
        const match = pickMangaMatch(
          parseKakuyomuSearchHits(html),
          lookup.titles,
          { year: lookup.year, type: lookup.type }
        )
        if (match && KAKUYOMU_WORK_ID.test(match.ref)) return match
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
      if (!KAKUYOMU_WORK_ID.test(series.ref)) return []
      const html = await this.client.text(
        `${KAKUYOMU_ORIGIN}/works/${encodeURIComponent(series.ref)}`
      )
      return parseKakuyomuChapters(html, series.ref).map(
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
      const match = KAKUYOMU_EPISODE_REF.exec(ref)
      const [, workId, episodeId] = match ?? []
      if (workId === undefined || episodeId === undefined) return undefined
      const html = await this.client.text(
        `${KAKUYOMU_ORIGIN}/works/${workId}/episodes/${episodeId}`
      )
      const text = parseKakuyomuText(html)
      if (text.length === 0) return undefined
      return {
        format: 'text',
        pages: [],
        text,
      }
    })
  }
}
