import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { asRecord, asString } from './http.js'
import { createMemoryStore } from './kv-store.js'
import type { KeyValueStore } from './kv-store.js'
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

export const MANGALIVRE_ID = 'mangalivre'
const ORIGIN = 'https://mangalivre.blog'
const LANGUAGE = 'pt-BR'
const MAX_SEARCH_TITLES = 3
const SLUG = /^[a-z0-9][a-z0-9-]*$/
const CHAPTER_PATH = /^\/capitulo\/[a-z0-9][a-z0-9-]*\/?$/
const CHAPTER_ITEM =
  /<article class="chapter-grid-item"[^>]*data-chapter-number="([^"]*)"(?:(?!<\/article>)[\s\S])*?href="https?:\/\/mangalivre\.blog(\/capitulo\/[^"]+)"/g
const READER_IMAGE = /<img\b[^>]*\bclass="chapter-image"[^>]*>/g
const IMAGE_SRC = /\b(?:data-src|src)="([^"]+)"/

export interface MangaLivreProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly enabled?: boolean
  readonly store?: KeyValueStore
  readonly intervalMs?: number
}

/** MangaLivre.blog: WordPress REST search, HTML chapter list and reader. */
export class MangaLivreProvider implements MangaSourceProvider {
  readonly id = MANGALIVRE_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly client: SiteClient

  constructor(options: MangaLivreProviderOptions = {}) {
    this.enabled = options.enabled ?? isSourceEnabled('MANGALIVRE')
    this.languages = this.enabled ? [LANGUAGE] : []
    this.client = new SiteClient({
      id: MANGALIVRE_ID,
      fetchImpl: options.fetchImpl,
      store:
        options.store ?? (options.fetchImpl ? createMemoryStore() : undefined),
      intervalMs: options.intervalMs ?? (options.fetchImpl ? 0 : undefined),
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
        latinOnly: true,
      })) {
        const query = new URLSearchParams({
          search: title,
          per_page: '10',
          _fields: 'id,slug,title,link',
        })
        const body = await this.client.json(
          `${ORIGIN}/wp-json/wp/v2/manga?${query}`
        )
        const candidates = (Array.isArray(body) ? body : []).flatMap(
          (entry) => {
            const record = asRecord(entry)
            const slug = asString(record?.slug)
            const name = asString(asRecord(record?.title)?.rendered)
            if (slug === undefined || name === undefined) return []
            return [{ ref: slug, title: decodeHtmlEntities(name) }]
          }
        )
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
      if (!this.enabled || !languages.includes(LANGUAGE) || !SLUG.test(series.ref))
        return []
      const html = await this.client.text(`${ORIGIN}/manga/${series.ref}/`)
      return [...html.matchAll(CHAPTER_ITEM)].map(([, number, path]) => ({
        language: LANGUAGE,
        number: number ?? '',
        ref: path ?? '',
      }))
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !CHAPTER_PATH.test(ref)) return undefined
      const html = await this.client.text(`${ORIGIN}${ref}`)
      const pages = [...html.matchAll(READER_IMAGE)].flatMap(([tag]) => {
        const url = IMAGE_SRC.exec(tag)?.[1]
        return url === undefined ? [] : [{ url: decodeHtmlEntities(url) }]
      })
      return pages.length > 0 ? { pages } : undefined
    })
  }
}
