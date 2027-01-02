import { asRecord, asString } from './http.js'
import { createMemoryStore } from './kv-store.js'
import type { KeyValueStore } from './kv-store.js'
import { isNovelMediaType } from './media-format.js'
import { guardProvider } from './run-provider.js'
import { SiteClient, isSourceEnabled } from './site-client.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'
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
  readonly enabled?: boolean
  readonly store?: KeyValueStore
  readonly intervalMs?: number
}

/**
 * ManhwaWeb: open JSON API (Spanish). Its image host answers 403 without a
 * `Referer`, so `getPages` hands that header back for the image fetch.
 */
export class ManhwaWebProvider implements MangaSourceProvider {
  readonly id = MANHWAWEB_ID
  readonly supportedMediaKinds = ['comic', 'novel'] as const
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: ManhwaWebProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('MANHWAWEB')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      id: MANHWAWEB_ID,
      fetchImpl: options.fetchImpl,
      store:
        options.store ?? (options.fetchImpl ? createMemoryStore() : undefined),
      intervalMs: options.intervalMs ?? (options.fetchImpl ? 0 : undefined),
      headers: {
        referer: SITE,
        origin: SITE.slice(0, -1),
      },
    })
  }

  private get(path: string): Promise<unknown> {
    return this.client.json(`${API}${path}`)
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      const wantNovel = isNovelMediaType(lookup.type)
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams(
          wantNovel
            ? { buscar: title, page: '0', tipo: 'novela' }
            : { buscar: title, page: '0' }
        )
        const body = asRecord(await this.get(`/manhwa/library?${query}`))
        const entries = Array.isArray(body?.data) ? body.data : []
        const candidates = entries.flatMap((entry) => {
          const record = asRecord(entry)
          const id = asString(record?._id)
          const entryTipo = asString(record?._tipo)?.trim().toLowerCase()
          if (wantNovel ? entryTipo !== 'novela' : entryTipo === 'novela') {
            return []
          }
          // The catalog mixes adult entries in; allow adult rows only when lookup.isAdult is true.
          const isErotic = record?._erotico
          if (
            id === undefined ||
            (lookup.isAdult === true
              ? isErotic !== 'no' && isErotic !== 'si'
              : isErotic !== 'no')
          ) {
            return []
          }
          return [record?.the_real_name, record?.name_esp].flatMap((name) => {
            const value = asString(name)
            return value === undefined ? [] : [{ ref: id, title: value }]
          })
        })
        const match = pickMangaMatch(candidates, lookup.titles, {
          year: lookup.year,
          type: lookup.type,
        })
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
      if (!this.enabled || !languages.includes(LANGUAGE) || !SAFE_ID.test(series.ref))
        return []
      const body = asRecord(
        await this.get(`/manhwa/see/${encodeURIComponent(series.ref)}`)
      )
      const entries = Array.isArray(body?.chapters) ? body.chapters : []
      return entries.flatMap((entry): RawMangaChapter[] => {
        const record = asRecord(entry)
        const number = record?.chapter
        const versions = Array.isArray(record?.versions) ? record.versions : []
        const latestVersionLink = versions
          .map((version) => asString(asRecord(version)?.link))
          .filter((link): link is string => link !== undefined && link !== '')
          .at(-1)
        const ref = (latestVersionLink ?? asString(record?.link))
          ?.split('/')
          .pop()
        if (typeof number !== 'number' || ref === undefined) return []
        if (!SAFE_ID.test(ref)) return []
        return [{ language: LANGUAGE, number: String(number), ref }]
      })
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !SAFE_ID.test(ref)) return undefined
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
