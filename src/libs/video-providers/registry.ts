import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { enrichAnimeEpisodesFromAniZip } from '../episodes/anizip-enrich.js'
import {
  normalizeSourceLanguages,
  normalizeSubtitleTrack,
} from './normalize-languages.js'
import {
  dedupeSources,
  dedupeSubtitles,
  loadPreResolveContext,
  upsertSources,
  upsertSubtitles,
} from './promote.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  SubtitleProvider,
  SubtitleProviderLookup,
  VideoProviderLookup,
  VideoSourceProvider,
} from './types.js'

export interface ResolveAllResult {
  readonly sources: readonly NormalizedVideoSource[]
  readonly subtitles: readonly NormalizedSubtitleTrack[]
  readonly providers: readonly string[]
}

export interface ResolveAndPromoteRequest {
  readonly malId: number
  readonly episodeNumber: number
  readonly anilistId?: number
  readonly title?: string
  readonly episodeId?: number
}

export interface ResolveAndPromoteResult {
  readonly resolved: boolean
  readonly sourcesPromoted: number
  readonly subtitlesPromoted: number
  readonly providers: readonly string[]
  /** True once every video and subtitle provider has settled. */
  readonly complete: boolean
  /** Video provider ids that had not settled when this result was taken. */
  readonly pendingProviders: readonly string[]
}

export type ResolveMode = 'first' | 'all'

export interface ResolveAndPromoteOptions {
  readonly mode?: ResolveMode
}

/**
 * `first` settles at the first promotion (or at completion when nothing
 * promotes); `full` settles once every provider has settled and promoted.
 */
export interface ResolveHandle {
  readonly first: Promise<ResolveAndPromoteResult>
  readonly full: Promise<ResolveAndPromoteResult>
}

/**
 * Default per-provider budget for `resolveAll`. Playback audit: every provider
 * but tatakai/Toko answers in under 4 s, while Toko takes 70-85 s and used to
 * hold the whole resolve.
 */
export const DEFAULT_PROVIDER_DEADLINE_MS = 12_000

export interface ProviderRegistryOptions {
  /** Max wait per provider in `resolveAll`; late providers contribute nothing. */
  readonly providerDeadlineMs?: number
}

class ProviderDeadlineError extends Error {
  constructor(id: string, deadlineMs: number) {
    super(`provider ${id} exceeded ${deadlineMs}ms`)
    this.name = 'ProviderDeadlineError'
  }
}

/**
 * Races `work` against a deadline. The late promise is observed so its
 * eventual rejection never surfaces as unhandled.
 */
const withDeadline = <T>(
  id: string,
  deadlineMs: number,
  work: Promise<T>
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ProviderDeadlineError(id, deadlineMs)),
      deadlineMs
    )
  })
  work.catch(() => undefined)
  return Promise.race([work, deadline])
    .catch((error: unknown) => {
      if (error instanceof ProviderDeadlineError) {
        console.warn(`[providers] ${error.message}: skipped`)
      }
      throw error
    })
    .finally(() => clearTimeout(timer))
}
export class ProviderRegistry {
  readonly providers: readonly VideoSourceProvider[]
  readonly subtitleProviders: readonly SubtitleProvider[]
  private readonly db: NodePgDatabase | null
  private readonly enrichInFlight = new Set<number>()
  private readonly providerDeadlineMs: number

  constructor(
    providers: readonly VideoSourceProvider[],
    db: NodePgDatabase | null = null,
    subtitleProviders: readonly SubtitleProvider[] = [],
    options: ProviderRegistryOptions = {}
  ) {
    this.providerDeadlineMs =
      options.providerDeadlineMs !== undefined && options.providerDeadlineMs > 0
        ? options.providerDeadlineMs
        : DEFAULT_PROVIDER_DEADLINE_MS
    this.providers = [...providers]
    this.db = db
    this.subtitleProviders = [...subtitleProviders]
  }

  get providerIds(): readonly string[] {
    return this.providers.map((provider) => provider.id)
  }

  get subtitleProviderIds(): readonly string[] {
    return this.subtitleProviders.map((provider) => provider.id)
  }

  async resolveAll(lookup: VideoProviderLookup): Promise<ResolveAllResult> {
    const subtitleLookup: SubtitleProviderLookup | null =
      lookup.malId !== undefined && lookup.malId !== null
        ? {
            malId: lookup.malId,
            anilistId: lookup.anilistId,
            episodeNumber: lookup.episodeNumber,
            title: lookup.title,
          }
        : null

    const [settled, subtitleSettled] = await Promise.all([
      Promise.allSettled(
        this.providers.map(async (provider) => ({
          id: provider.id,
          result: await withDeadline(
            provider.id,
            this.providerDeadlineMs,
            Promise.resolve().then(() => provider.resolveEpisode(lookup))
          ),
        }))
      ),
      subtitleLookup !== null && this.subtitleProviders.length > 0
        ? Promise.allSettled(
            this.subtitleProviders.map((provider) =>
              withDeadline(
                provider.id,
                this.providerDeadlineMs,
                Promise.resolve().then(() =>
                  provider.resolveSubtitles(subtitleLookup)
                )
              )
            )
          )
        : Promise.resolve([]),
    ])

    const bestSourceByKey = new Map<string, NormalizedVideoSource>()
    const subtitleByKey = new Map<string, NormalizedSubtitleTrack>()
    const contributingProviders: string[] = []

    // Canonical code + src is the dedup key; unknown languages are dropped.
    const addSubtitle = (rawSubtitle: NormalizedSubtitleTrack): void => {
      const subtitle = normalizeSubtitleTrack(rawSubtitle)
      if (subtitle === null) return
      const key = `${subtitle.language}\0${subtitle.src}`
      if (!subtitleByKey.has(key)) {
        subtitleByKey.set(key, subtitle)
      }
    }

    for (const entry of settled) {
      if (entry.status !== 'fulfilled') continue
      const { id, result } = entry.value

      if (result.sources.length > 0) {
        contributingProviders.push(id)
      }

      for (const rawSource of result.sources) {
        const source = normalizeSourceLanguages(rawSource)
        const key = `${source.provider}\0${source.audio}`
        const existing = bestSourceByKey.get(key)
        if (existing === undefined || source.priority < existing.priority) {
          bestSourceByKey.set(key, source)
        }
      }

      for (const rawSubtitle of result.subtitles) {
        addSubtitle(rawSubtitle)
      }
    }

    for (const entry of subtitleSettled) {
      if (entry.status !== 'fulfilled') continue
      for (const rawSubtitle of entry.value) {
        addSubtitle(rawSubtitle)
      }
    }

    return {
      sources: Array.from(bestSourceByKey.values()),
      subtitles: Array.from(subtitleByKey.values()),
      providers: contributingProviders,
    }
  }

  async resolveAndPromote(
    request: ResolveAndPromoteRequest,
    options: ResolveAndPromoteOptions = {}
  ): Promise<ResolveAndPromoteResult> {
    const handle = this.startResolveAndPromote(request)
    return options.mode === 'first' ? handle.first : handle.full
  }

  /**
   * Starts one full resolve and exposes both its first-promotion signal and
   * its completion. Providers promote incrementally as each one settles.
   */
  startResolveAndPromote(request: ResolveAndPromoteRequest): ResolveHandle {
    let resolveFirst!: (result: ResolveAndPromoteResult) => void
    let rejectFirst!: (error: unknown) => void
    const first = new Promise<ResolveAndPromoteResult>((resolve, reject) => {
      resolveFirst = resolve
      rejectFirst = reject
    })
    const full = this.runResolve(request, resolveFirst).then(
      (result) => {
        resolveFirst(result)
        return result
      },
      (error: unknown) => {
        rejectFirst(error)
        throw error
      }
    )
    // A caller awaits only one of the two; never leave the other unhandled.
    first.catch(() => undefined)
    full.catch(() => undefined)
    return { first, full }
  }

  private async runResolve(
    request: ResolveAndPromoteRequest,
    signalFirst: (result: ResolveAndPromoteResult) => void
  ): Promise<ResolveAndPromoteResult> {
    const { db } = this
    let anilistId = request.anilistId
    let title = request.title
    let episodeId = request.episodeId
    let synonyms: readonly string[] = []

    if (db !== null) {
      const context = await loadPreResolveContext(db, request)
      anilistId = context.anilistId ?? anilistId
      title = context.title ?? title
      episodeId = context.episodeId
      synonyms = context.synonyms
      if (
        context.episodeNeedsMetadata &&
        !this.enrichInFlight.has(request.malId)
      ) {
        this.enrichInFlight.add(request.malId)
        void enrichAnimeEpisodesFromAniZip(db, request.malId)
          .catch(() => {})
          .finally(() => {
            this.enrichInFlight.delete(request.malId)
          })
      }
      if (episodeId === undefined) {
        return {
          resolved: false,
          sourcesPromoted: 0,
          subtitlesPromoted: 0,
          providers: [],
          complete: true,
          pendingProviders: [],
        }
      }
    }

    const lookup: VideoProviderLookup = {
      anilistId: anilistId ?? null,
      malId: request.malId,
      episodeNumber: request.episodeNumber,
      title,
      ...(synonyms.length > 0 ? { synonyms: [...synonyms] } : {}),
    }
    const subtitleLookup: SubtitleProviderLookup = {
      malId: request.malId,
      anilistId: lookup.anilistId,
      episodeNumber: request.episodeNumber,
      title,
    }

    const pending = new Set(this.providers.map((provider) => provider.id))
    let pendingSubtitleCount = this.subtitleProviders.length
    const contributing = new Map<string, number>()
    const seenSubtitles = new Set<string>()
    let sourcesPromoted = 0
    let subtitlesPromoted = 0
    let persistError: unknown
    let hasPersistError = false
    let signaled = false

    const snapshot = (): ResolveAndPromoteResult => ({
      resolved: sourcesPromoted > 0,
      sourcesPromoted,
      subtitlesPromoted,
      providers: [...contributing.entries()]
        .sort((a, b) => a[1] - b[1])
        .map(([id]) => id),
      complete: pending.size === 0 && pendingSubtitleCount === 0,
      pendingProviders: [...pending],
    })

    const persist = async (
      sources: NormalizedVideoSource[],
      subtitles: NormalizedSubtitleTrack[]
    ): Promise<void> => {
      if (db !== null && episodeId !== undefined) {
        await upsertSources(db, episodeId, sources)
        await upsertSubtitles(db, episodeId, subtitles)
      }
      sourcesPromoted += sources.length
      subtitlesPromoted += subtitles.length
    }

    const warn = (label: string, error: unknown): void => {
      console.warn(
        `[providers] ${label} failed: ${error instanceof Error ? error.message : String(error)}`
      )
    }

    const persistSafely = async (
      label: string,
      sources: NormalizedVideoSource[],
      subtitles: NormalizedSubtitleTrack[]
    ): Promise<boolean> => {
      try {
        await persist(sources, subtitles)
        return true
      } catch (error) {
        if (!hasPersistError) {
          hasPersistError = true
          persistError = error
        }
        warn(label, error)
        return false
      }
    }

    const settleVideo = async (
      provider: VideoSourceProvider,
      index: number
    ): Promise<void> => {
      let sources: NormalizedVideoSource[] = []
      let subtitles: NormalizedSubtitleTrack[] = []
      try {
        const result = await withDeadline(
          provider.id,
          this.providerDeadlineMs,
          Promise.resolve().then(() => provider.resolveEpisode(lookup))
        )
        sources = dedupeSources(result.sources)
        subtitles = dedupeSubtitles(result.subtitles, seenSubtitles)
      } catch (error) {
        if (!(error instanceof ProviderDeadlineError)) {
          warn(provider.id, error)
        }
      }
      const persisted = await persistSafely(provider.id, sources, subtitles)
      pending.delete(provider.id)
      if (persisted && sources.length > 0) {
        contributing.set(provider.id, index)
        if (!signaled) {
          signaled = true
          signalFirst(snapshot())
        }
      }
    }

    const settleSubtitle = async (
      provider: SubtitleProvider
    ): Promise<void> => {
      let subtitles: NormalizedSubtitleTrack[] = []
      try {
        const tracks = await withDeadline(
          provider.id,
          this.providerDeadlineMs,
          Promise.resolve().then(() =>
            provider.resolveSubtitles(subtitleLookup)
          )
        )
        subtitles = dedupeSubtitles(tracks, seenSubtitles)
      } catch (error) {
        if (!(error instanceof ProviderDeadlineError)) {
          warn(`${provider.id} subtitles`, error)
        }
      }
      await persistSafely(`${provider.id} subtitles`, [], subtitles)
      pendingSubtitleCount -= 1
    }

    await Promise.all([
      ...this.providers.map(settleVideo),
      ...this.subtitleProviders.map(settleSubtitle),
    ])

    // Persistence failing with nothing promoted must surface, not look empty.
    if (hasPersistError && sourcesPromoted === 0) {
      throw persistError
    }
    return snapshot()
  }
}
