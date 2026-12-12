import { createProviderFetch } from '../video-providers/provider-proxy.js'
import { BROWSER_USER_AGENT } from './constants.js'
import { asRecord, asString, fetchJson } from './http.js'
import { guardProvider } from './run-provider.js'
import { pickMangaMatch } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const MANHWAWEB_ID = 'manhwaweb'
const API = 'https://api.manhwaweb.com'
const SITE = 'https://manhwaweb.com/'
const LANGUAGE = 'es'
const MAX_SEARCH_TITLES = 3
/** Series `_id` and chapter refs (`<_id>-<chapter>_01`) share this alphabet. */
const SAFE_ID = /^[A-Za-z0-9._-]{1,200}$/

export interface ManhwaWebProviderOptions {
  readonly fetchImpl?: typeof fetch
}

/**
 * ManhwaWeb: open JSON API (Spanish). Its image host answers 403 without a
 * `Referer`, so `getPages` hands that header back for the image fetch.
 */
export class ManhwaWebProvider implements MangaSourceProvider {
  readonly id = MANHWAWEB_ID
  readonly languages = [LANGUAGE]
  private readonly fetchImpl: typeof fetch

  constructor(options: ManhwaWebProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? createProviderFetch()
  }

  private get(path: string): Promise<unknown> {
    return fetchJson(`${API}${path}`, {
      fetchImpl: this.fetchImpl,
      headers: {
        'user-agent': BROWSER_USER_AGENT,
        referer: SITE,
        origin: SITE.slice(0, -1),
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      for (const title of lookup.titles.slice(0, MAX_SEARCH_TITLES)) {
        const query = new URLSearchParams({ buscar: title, page: '0' })
        const body = asRecord(await this.get(`/manhwa/library?${query}`))
        const entries = Array.isArray(body?.data) ? body.data : []
        const candidates = entries.flatMap((entry) => {
          const record = asRecord(entry)
          const id = asString(record?._id)
          // The catalog mixes adult entries in; only explicit `no` passes.
          if (id === undefined || record?._erotico !== 'no') return []
          return [record?.the_real_name, record?.name_esp].flatMap((name) => {
            const value = asString(name)
            return value === undefined ? [] : [{ ref: id, title: value }]
          })
        })
        const match = pickMangaMatch(candidates, lookup.titles)
        if (match) return match
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!languages.includes(LANGUAGE) || !SAFE_ID.test(series.ref)) return []
      const body = asRecord(
        await this.get(`/manhwa/see/${encodeURIComponent(series.ref)}`)
      )
      const entries = Array.isArray(body?.chapters) ? body.chapters : []
      return entries.flatMap((entry): RawMangaChapter[] => {
        const record = asRecord(entry)
        const number = record?.chapter
        const ref = asString(record?.link)?.split('/').pop()
        if (typeof number !== 'number' || ref === undefined) return []
        if (!SAFE_ID.test(ref)) return []
        return [{ language: LANGUAGE, number: String(number), ref }]
      })
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!SAFE_ID.test(ref)) return undefined
      const body = asRecord(
        await this.get(`/chapters/see_new/${encodeURIComponent(ref)}`)
      )
      const images = Array.isArray(body?.img) ? body.img : []
      const pages = images.flatMap((url) =>
        typeof url === 'string' && /^https?:\/\//.test(url) ? [{ url }] : []
      )
      return pages.length > 0
        ? { pages, headers: { Referer: SITE } }
        : undefined
    })
  }
}
