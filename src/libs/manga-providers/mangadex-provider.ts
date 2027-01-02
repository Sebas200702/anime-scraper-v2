import { createProviderFetch } from '../video-providers/provider-proxy.js'
import { asRecord, asString } from './http.js'
import { createDefaultStore } from './kv-store-redis.js'
import type { KeyValueStore } from './kv-store.js'
import { MangaDexClient } from './mangadex-client.js'
import { readFeedCache, writeFeedCache } from './mangadex-feed-cache.js'
import { fetchMangaDexFeed } from './mangadex-feed.js'
import { MangaDexGuard, isMangaDexEnabled } from './mangadex-guard.js'
import { TO_MANGADEX } from './mangadex-languages.js'
import { allTitles, availableLanguages, pickTitle } from './mangadex-parsers.js'
import { guardProvider } from './run-provider.js'
import { pickMangaMatch, selectSearchTitles } from './title-match.js'
import type {
  MangaLookup,
  MangaPages,
  MangaSeriesRef,
  MangaSourceProvider,
  RawMangaChapter,
} from './types.js'

export const MANGADEX_ID = 'mangadex'
const MAX_SEARCH_TITLES = 3
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export interface MangaDexProviderOptions {
  readonly fetchImpl?: typeof fetch
  readonly atHomePerMinute?: number
  readonly now?: () => number
  readonly enabled?: boolean
  /** Shared cache/limiter backend; defaults to Dragonfly (`REDIS_URL`) or memory. */
  readonly store?: KeyValueStore
  readonly sleep?: (ms: number) => Promise<void>
}

export class MangaDexProvider implements MangaSourceProvider {
  readonly id = MANGADEX_ID
  readonly languages: readonly string[]
  private readonly enabled: boolean
  private readonly store: KeyValueStore
  private readonly guard: MangaDexGuard
  private readonly client: MangaDexClient

  constructor(options: MangaDexProviderOptions = {}) {
    this.enabled = options.enabled ?? isMangaDexEnabled()
    this.languages = this.enabled ? Object.keys(TO_MANGADEX) : []
    this.store = options.store ?? createDefaultStore()
    this.guard = new MangaDexGuard({
      store: this.store,
      ...(options.now ? { now: options.now } : {}),
      ...(options.sleep ? { sleep: options.sleep } : {}),
      ...(options.atHomePerMinute
        ? { atHomePerMinute: options.atHomePerMinute }
        : {}),
    })
    this.client = new MangaDexClient({
      fetchImpl: options.fetchImpl ?? createProviderFetch(),
      guard: this.guard,
      ...(options.sleep ? { sleep: options.sleep } : {}),
    })
  }

  search(lookup: MangaLookup): Promise<MangaSeriesRef | undefined> {
    return guardProvider(this.id, 'search', undefined, async () => {
      if (!this.enabled) return undefined
      // Direct crosswalk fast-path: skips title search completely.
      if (lookup.mangadexId !== undefined && UUID.test(lookup.mangadexId)) {
        try {
          const body = asRecord(
            await this.client.get(`/manga/${lookup.mangadexId}`)
          )
          const attributes = asRecord(asRecord(body?.data)?.attributes)
          if (attributes !== null) {
            return {
              ref: lookup.mangadexId,
              title: pickTitle(attributes) || (lookup.titles[0] ?? ''),
              availableLanguages: availableLanguages(attributes),
            }
          }
        } catch {
          // Fall back to the known UUID even if metadata fetch fails transiently.
        }
        return {
          ref: lookup.mangadexId,
          title: lookup.titles[0] ?? '',
        }
      }

      const contentRatings =
        lookup.isAdult === true
          ? ['safe', 'suggestive', 'erotica', 'pornographic']
          : ['safe', 'suggestive', 'erotica']

      for (const title of selectSearchTitles(lookup.titles, {
        max: MAX_SEARCH_TITLES,
      })) {
        const query = new URLSearchParams({
          title,
          limit: '10',
          'order[relevance]': 'desc',
        })
        for (const rating of contentRatings) {
          query.append('contentRating[]', rating)
        }
        const body = asRecord(await this.client.get(`/manga?${query}`))
        const entries = Array.isArray(body?.data) ? body.data : []
        const candidates = entries.flatMap((entry) => {
          const record = asRecord(entry)
          const id = asString(record?.id)
          const attributes = asRecord(record?.attributes)
          if (id === undefined || attributes === null) return []
          return [{ id, attributes }]
        })
        // MAL and AniList links are exact identities; titles are the fallback.
        const linked = candidates.find(({ attributes }) => {
          const links = asRecord(attributes.links)
          if (links?.mal === String(lookup.malId)) return true
          return (
            lookup.anilistId !== undefined &&
            links?.al === String(lookup.anilistId)
          )
        })
        const titlePool =
          lookup.isAdult === false
            ? candidates.filter(
                ({ attributes }) => attributes.contentRating !== 'pornographic'
              )
            : candidates
        const names = titlePool.flatMap(({ id, attributes }) => {
          const year =
            typeof attributes.year === 'number' ? attributes.year : null
          return allTitles(attributes).map((name) => ({
            ref: id,
            title: name,
            year,
          }))
        })
        const match = linked
          ? undefined
          : pickMangaMatch(names, lookup.titles, {
              year: lookup.year,
              type: lookup.type,
            })
        const hit = linked ?? candidates.find(({ id }) => id === match?.ref)
        if (hit === undefined) continue
        return {
          ref: hit.id,
          title: linked ? pickTitle(hit.attributes) : (match?.title ?? ''),
          availableLanguages: availableLanguages(hit.attributes),
        }
      }
      return undefined
    })
  }

  listChapters(
    series: MangaSeriesRef,
    languages: readonly string[]
  ): Promise<readonly RawMangaChapter[]> {
    return guardProvider(this.id, 'listChapters', [], async () => {
      if (!this.enabled || !UUID.test(series.ref)) return []
      const available = series.availableLanguages
      const natives = [
        ...new Set(
          languages
            .filter((language) => available?.includes(language) ?? true)
            .flatMap((language) => TO_MANGADEX[language] ?? [])
        ),
      ]
      if (natives.length === 0) return []
      const cached = await readFeedCache(this.store, series.ref, natives)
      const missing = natives.filter((native) => !cached.has(native))
      const rows = [...cached.values()].flat()
      if (missing.length === 0) return rows
      const fetched = await fetchMangaDexFeed(this.client, series.ref, missing)
      for (const native of missing) {
        const own = fetched.filter(
          ({ language }) => TO_MANGADEX[language] === native
        )
        await writeFeedCache(this.store, series.ref, native, own)
      }
      return [...rows, ...fetched]
    })
  }

  getPages(ref: string): Promise<MangaPages | undefined> {
    return guardProvider(this.id, 'getPages', undefined, async () => {
      if (!this.enabled || !UUID.test(ref)) return undefined
      if (!(await this.guard.takeAtHome())) return undefined
      const body = asRecord(await this.client.get(`/at-home/server/${ref}`))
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
