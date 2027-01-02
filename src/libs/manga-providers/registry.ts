import { canonicalizeLanguage } from '../languages/canonical.js'
import {
  DEFAULT_MANGA_PROVIDER_DEADLINE_MS,
  SUPPORTED_MANGA_LANGUAGES,
} from './constants.js'
import { type KeyValueStore, createMemoryStore } from './kv-store.js'
import { type MangaMediaKind, mediaKindForType } from './media-format.js'
import { filterChaptersByMetadata, normalizeChapters } from './normalize.js'
import { errorMessage, logProvider, withDeadline } from './run-provider.js'
import { readSeriesCache, writeSeriesCache } from './series-cache.js'
import type {
  MangaLookup,
  MangaPages,
  MangaResolveHandle,
  MangaResolveRequest,
  MangaResolveResult,
  MangaSourceProvider,
  NormalizedMangaChapter,
  RawMangaChapter,
} from './types.js'

/** `missing`: no such manga row. */
export type MangaContextResult =
  | {
      readonly status: 'found'
      readonly anilistId?: number
      readonly mangadexId?: string
      readonly mangaupdatesId?: number
      readonly mangabakaId?: number
      readonly year?: number
      readonly type?: string
      readonly publicationStatus?: string
      readonly expectedChapters?: number
      readonly isAdult?: boolean
      /** Title, English/Japanese titles and synonyms from the DB. */
      readonly titles: readonly string[]
    }
  | { readonly status: 'missing' }

/** DB access, injected so providers and tests never touch Postgres. */
export interface MangaStore {
  loadContext(malId: number): Promise<MangaContextResult>
  /** Upserts chapters and their sources; returns the chapters written. */
  persist(
    malId: number,
    chapters: readonly NormalizedMangaChapter[]
  ): Promise<number>
  /** Deletes stored sources not in `allowedProviders` and prunes orphan chapters. */
  pruneIncompatibleSources?(
    malId: number,
    allowedProviders: readonly string[]
  ): Promise<number>
}

export interface MangaRegistryOptions {
  readonly providerDeadlineMs?: number
  /** Shared cache backend for `(provider, malId) -> MangaSeriesRef`. */
  readonly cacheStore?: KeyValueStore
}

const EMPTY_RESULT: MangaResolveResult = {
  resolved: false,
  chaptersPromoted: 0,
  providers: [],
  complete: true,
  pendingProviders: [],
}

const uniqueTitles = (titles: readonly (string | undefined)[]): string[] => {
  const seen = new Set<string>()
  for (const raw of titles) {
    const title = raw?.trim()
    if (title) seen.add(title)
  }
  return [...seen]
}

const resolveLanguages = (requested?: readonly string[]): string[] => {
  if (requested === undefined || requested.length === 0) {
    return [...SUPPORTED_MANGA_LANGUAGES]
  }
  const codes = requested.flatMap((raw) => {
    const code = canonicalizeLanguage(raw)?.code
    return code === undefined ? [] : [code]
  })
  return [...new Set(codes)]
}

const providerSupportsKind = (
  provider: MangaSourceProvider,
  kind: MangaMediaKind
): boolean => {
  if (provider.supportedMediaKinds !== undefined) {
    return provider.supportedMediaKinds.includes(kind)
  }
  return (provider.contentFormat ?? 'images') === 'text'
    ? kind === 'novel'
    : kind === 'comic'
}

export class MangaProviderRegistry {
  readonly providers: readonly MangaSourceProvider[]
  private readonly store: MangaStore
  private readonly cacheStore: KeyValueStore
  private readonly providerDeadlineMs: number

  constructor(
    providers: readonly MangaSourceProvider[],
    store: MangaStore,
    options: MangaRegistryOptions = {}
  ) {
    this.providers = [...providers]
    this.store = store
    this.cacheStore = options.cacheStore ?? createMemoryStore()
    this.providerDeadlineMs =
      options.providerDeadlineMs !== undefined && options.providerDeadlineMs > 0
        ? options.providerDeadlineMs
        : DEFAULT_MANGA_PROVIDER_DEADLINE_MS
  }

  get providerIds(): readonly string[] {
    return this.providers.map((provider) => provider.id)
  }

  /** Stateless and never persisted: page URLs are signed or expire. */
  async resolvePages(
    providerId: string,
    ref: string,
    language?: string
  ): Promise<MangaPages | undefined> {
    const provider = this.providers.find(({ id }) => id === providerId)
    if (provider === undefined) return undefined
    try {
      return await withDeadline(
        provider.id,
        this.providerDeadlineMs,
        Promise.resolve().then(() => provider.getPages(ref, language))
      )
    } catch (error) {
      logProvider('warn', 'pages_failed', {
        provider: provider.id,
        error: errorMessage(error),
      })
      return undefined
    }
  }

  /**
   * Resolves chapters on demand. `first` settles on the first provider that
   * promotes chapters; `full` once every provider has settled.
   */
  startResolve(request: MangaResolveRequest): MangaResolveHandle {
    let resolveFirst!: (result: MangaResolveResult) => void
    let rejectFirst!: (error: unknown) => void
    const first = new Promise<MangaResolveResult>((resolve, reject) => {
      resolveFirst = resolve
      rejectFirst = reject
    })
    let current = (): MangaResolveResult => EMPTY_RESULT
    const full = this.runResolve(request, resolveFirst, (read) => {
      current = read
    }).then(
      (result) => {
        resolveFirst(result)
        return result
      },
      (error: unknown) => {
        rejectFirst(error)
        throw error
      }
    )
    first.catch(() => undefined)
    full.catch(() => undefined)
    return { first, full, current: () => current() }
  }

  private async runResolve(
    request: MangaResolveRequest,
    signalFirst: (result: MangaResolveResult) => void,
    exposeSnapshot: (read: () => MangaResolveResult) => void
  ): Promise<MangaResolveResult> {
    const context = await this.store.loadContext(request.malId)
    if (context.status === 'missing') return EMPTY_RESULT

    const lookup: MangaLookup = {
      malId: request.malId,
      ...((request.anilistId ?? context.anilistId) !== undefined
        ? { anilistId: request.anilistId ?? context.anilistId }
        : {}),
      ...(context.mangadexId !== undefined
        ? { mangadexId: context.mangadexId }
        : {}),
      ...(context.mangaupdatesId !== undefined
        ? { mangaupdatesId: context.mangaupdatesId }
        : {}),
      ...(context.mangabakaId !== undefined
        ? { mangabakaId: context.mangabakaId }
        : {}),
      ...(context.year !== undefined ? { year: context.year } : {}),
      ...(context.type !== undefined ? { type: context.type } : {}),
      ...(context.publicationStatus !== undefined
        ? { status: context.publicationStatus }
        : {}),
      ...(context.expectedChapters !== undefined
        ? { expectedChapters: context.expectedChapters }
        : {}),
      ...(context.isAdult !== undefined ? { isAdult: context.isAdult } : {}),
      titles: uniqueTitles([
        request.title,
        ...context.titles,
        ...(request.synonyms ?? []),
      ]),
    }
    const languages = resolveLanguages(request.languages)
    const wanted = new Set(languages)
    const targetKind = mediaKindForType(lookup.type)
    if (
      targetKind === 'novel' &&
      this.store.pruneIncompatibleSources !== undefined
    ) {
      const allowedNovelProviders = this.providers
        .filter((provider) => providerSupportsKind(provider, 'novel'))
        .map((provider) => provider.id)
      try {
        await this.store.pruneIncompatibleSources(
          request.malId,
          allowedNovelProviders
        )
      } catch (error) {
        logProvider('warn', 'prune_incompatible_failed', {
          malId: request.malId,
          error: errorMessage(error),
        })
      }
    }
    const eligible = this.providers.filter(
      (provider) =>
        providerSupportsKind(provider, targetKind) &&
        provider.languages.some((language) => wanted.has(language))
    )

    const pending = new Set(eligible.map(({ id }) => id))
    const contributing = new Map<string, number>()
    const promotedKeys = new Set<string>()
    const promotedLanguages = new Set<string>()
    let persistError: unknown
    let hasPersistError = false
    let signaled = false

    const snapshot = (): MangaResolveResult => ({
      resolved: promotedKeys.size > 0,
      chaptersPromoted: promotedKeys.size,
      providers: [...contributing.entries()]
        .sort((a, b) => a[1] - b[1])
        .map(([id]) => id),
      complete: pending.size === 0,
      pendingProviders: [...pending],
      languages: [...promotedLanguages].sort(),
    })
    exposeSnapshot(snapshot)

    const gather = async (
      provider: MangaSourceProvider
    ): Promise<readonly RawMangaChapter[]> => {
      let series = await readSeriesCache(
        this.cacheStore,
        provider.id,
        lookup.malId
      )
      if (series === undefined) {
        series = await provider.search(lookup)
        if (series === undefined) return []
        await writeSeriesCache(this.cacheStore, provider.id, lookup.malId, series)
      }
      const served = languages.filter((language) =>
        provider.languages.includes(language)
      )
      return provider.listChapters(series, served)
    }

    const settle = async (
      provider: MangaSourceProvider,
      index: number
    ): Promise<void> => {
      const startedAt = Date.now()
      let chapters: NormalizedMangaChapter[] = []
      try {
        const raw = await withDeadline(
          provider.id,
          this.providerDeadlineMs,
          Promise.resolve().then(() => gather(provider))
        )
        chapters = normalizeChapters(
          [{ provider: provider.id, chapters: raw }],
          wanted
        )
        const checked = filterChaptersByMetadata(chapters, {
          status: lookup.status,
          expectedChapters: lookup.expectedChapters,
          trustedSeries:
            provider.id === 'mangadex' && Boolean(lookup.mangadexId),
        })
        if (checked.rejectedSeries) {
          logProvider('warn', 'series_chapter_mismatch', {
            provider: provider.id,
            malId: request.malId,
            expectedChapters: lookup.expectedChapters,
          })
          chapters = []
        } else {
          chapters = checked.chapters
        }
      } catch (error) {
        logProvider('warn', 'provider_failed', {
          provider: provider.id,
          malId: request.malId,
          error: errorMessage(error),
          ms: Date.now() - startedAt,
        })
      }

      let persisted = false
      if (chapters.length > 0) {
        try {
          await this.store.persist(request.malId, chapters)
          persisted = true
        } catch (error) {
          if (!hasPersistError) {
            hasPersistError = true
            persistError = error
          }
          logProvider('warn', 'persist_failed', {
            provider: provider.id,
            malId: request.malId,
            error: errorMessage(error),
          })
        }
      }
      pending.delete(provider.id)
      if (!persisted) return
      for (const { language, number } of chapters) {
        promotedKeys.add(`${language}\0${number}`)
        promotedLanguages.add(language)
      }
      contributing.set(provider.id, index)
      logProvider('info', 'provider_done', {
        provider: provider.id,
        malId: request.malId,
        chapters: chapters.length,
        ms: Date.now() - startedAt,
      })
      if (!signaled) {
        signaled = true
        signalFirst(snapshot())
      }
    }

    await Promise.all(eligible.map(settle))

    // Persistence failing with nothing promoted must surface, not look empty.
    if (hasPersistError && promotedKeys.size === 0) throw persistError
    return snapshot()
  }
}
