import { canonicalizeLanguage } from '../languages/canonical.js'
import { MANGADEX_USER_AGENT } from './constants.js'
import { asRecord, asString, fetchJson } from './http.js'
import { createProviderFetch } from '../video-providers/provider-proxy.js'
import { guardProvider } from './run-provider.js'
import { TokenBucket } from './token-bucket.js'
import { pickMangaMatch } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const MANGADEX_ID = 'mangadex'
const API = 'https://api.mangadex.org'
const FEED_PAGE_SIZE = 100
const FEED_CONCURRENCY = 4
const MAX_FEED_PAGES = 40
const MAX_SEARCH_TITLES = 3
const AT_HOME_PER_MINUTE = 40
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Canonical language -> MangaDex `translatedLanguage`. */
const TO_MANGADEX: Readonly<Record<string, string>> = {
  en: 'en',
  es: 'es',
  'es-419': 'es-la',
  'pt-BR': 'pt-br',
  fr: 'fr',
  it: 'it',
  id: 'id',
}
const FROM_MANGADEX = new Map(
  Object.entries(TO_MANGADEX).map(([canonical, native]) => [native, canonical])
)

export interface MangaDexProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly atHomePerMinute?: number
  readonly now?: () => number
}

export class MangaDexProvider implements MangaSourceProvider {
  readonly id = MANGADEX_ID
  readonly languages = Object.keys(TO_MANGADEX)
  private readonly fetchImpl: typeof fetch
  private readonly atHomeBucket: TokenBucket

  constructor(options: MangaDexProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? createProviderFetch()
    this.atHomeBucket = new TokenBucket(
      options.atHomePerMinute ?? AT_HOME_PER_MINUTE,
      options.now
    )
  }

  private get(path: string): Promise<unknown> {
    return fetchJson(`${API}${path}`, {
      fetchImpl: this.fetchImpl,
      headers: {
        'user-agent': MANGADEX_USER_AGENT,
        accept: 'application/json',
      },
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      for (const title of lookup.titles.slice(0, MAX_SEARCH_TITLES)) {
        const query = new URLSearchParams({ title, limit: '10' })
        const body = asRecord(await this.get(`/manga?${query}`))
        const entries = Array.isArray(body?.data) ? body.data : []
        const candidates = entries.flatMap((entry) => {
          const record = asRecord(entry)
          const id = asString(record?.id)
          const attributes = asRecord(record?.attributes)
          if (id === undefined || attributes === null) return []
          return [{ id, attributes }]
        })
        // The MAL link is an exact identity; titles are the fallback.
        const linked = candidates.find(
          ({ attributes }) =>
            asRecord(attributes.links)?.mal === String(lookup.malId)
        )
        if (linked)
          return { ref: linked.id, title: pickTitle(linked.attributes) }
        const names = candidates.flatMap(({ id, attributes }) =>
          allTitles(attributes).map((name) => ({ ref: id, title: name }))
        )
        const match = pickMangaMatch(names, lookup.titles)
        if (match) return { ref: match.ref, title: match.title }
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      const native = languages.flatMap(
        (language) => TO_MANGADEX[language] ?? []
      )
      if (native.length === 0 || !UUID.test(series.ref)) return []
      const page = (offset: number) => this.feedPage(series.ref, native, offset)
      const first = await page(0)
      const pages = Math.min(
        Math.ceil(first.total / FEED_PAGE_SIZE),
        MAX_FEED_PAGES
      )
      const rows = [...first.rows]
      const offsets = Array.from(
        { length: Math.max(pages - 1, 0) },
        (_, index) => (index + 1) * FEED_PAGE_SIZE
      )
      for (let i = 0; i < offsets.length; i += FEED_CONCURRENCY) {
        const batch = await Promise.all(
          offsets.slice(i, i + FEED_CONCURRENCY).map(page)
        )
        for (const result of batch) rows.push(...result.rows)
      }
      return rows
    })
  }

  private async feedPage(
    mangaId: string,
    native: readonly string[],
    offset: number
  ): Promise<{ total: number; rows: RawMangaChapter[] }> {
    const query = new URLSearchParams({
      limit: String(FEED_PAGE_SIZE),
      offset: String(offset),
      includeExternalUrl: '0',
      includeEmptyPages: '0',
    })
    for (const language of native)
      query.append('translatedLanguage[]', language)
    query.append('includes[]', 'scanlation_group')
    query.append('order[chapter]', 'asc')
    const body = asRecord(await this.get(`/manga/${mangaId}/feed?${query}`))
    const total = typeof body?.total === 'number' ? body.total : 0
    const entries = Array.isArray(body?.data) ? body.data : []
    return { total, rows: entries.flatMap((entry) => toRawChapter(entry)) }
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!UUID.test(ref) || !this.atHomeBucket.tryTake()) return undefined
      const body = asRecord(await this.get(`/at-home/server/${ref}`))
      const baseUrl = asString(body?.baseUrl)
      const chapter = asRecord(body?.chapter)
      const hash = asString(chapter?.hash)
      const files = Array.isArray(chapter?.data) ? chapter.data : []
      if (baseUrl === undefined || hash === undefined) return undefined
      const pages = files.flatMap((file) =>
        typeof file === 'string'
          ? [{ url: `${baseUrl}/data/${hash}/${file}` }]
          : []
      )
      return pages.length > 0 ? { pages } : undefined
    })
  }
}

const allTitles = (attributes: Record<string, unknown>): string[] => {
  const main = Object.values(asRecord(attributes.title) ?? {})
  const alts = Array.isArray(attributes.altTitles) ? attributes.altTitles : []
  const altValues = alts.flatMap((alt) => Object.values(asRecord(alt) ?? {}))
  return [...main, ...altValues].filter(
    (value): value is string => typeof value === 'string'
  )
}

const pickTitle = (attributes: Record<string, unknown>): string =>
  allTitles(attributes)[0] ?? ''

const toRawChapter = (entry: unknown): RawMangaChapter[] => {
  const record = asRecord(entry)
  const id = asString(record?.id)
  const attributes = asRecord(record?.attributes)
  if (id === undefined || attributes === null) return []
  const native = asString(attributes.translatedLanguage)
  const language = native && FROM_MANGADEX.get(native)
  const chapter = asString(attributes.chapter)
  if (!language || chapter === undefined) return []
  if (canonicalizeLanguage(language) === null) return []
  const relationships = Array.isArray(record?.relationships)
    ? record.relationships
    : []
  const group = relationships
    .map((relation) => asRecord(relation))
    .find((relation) => relation?.type === 'scanlation_group')
  return [
    {
      language,
      number: chapter,
      ref: id,
      external: asString(attributes.externalUrl) !== undefined,
      ...(asString(attributes.title)
        ? { title: asString(attributes.title) }
        : {}),
      ...(typeof attributes.pages === 'number' && attributes.pages > 0
        ? { pageCount: attributes.pages }
        : {}),
      ...(asString(asRecord(group?.attributes)?.name)
        ? { groupName: asString(asRecord(group?.attributes)?.name) }
        : {}),
    },
  ]
}
