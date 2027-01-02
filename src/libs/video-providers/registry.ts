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
  /** Deduped sources gathered so far, in provider order. */
  readonly sources: readonly NormalizedVideoSource[]
  /** Deduped subtitle tracks gathered so far. */
  readonly subtitles: readonly NormalizedSubtitleTrack[]
}

const EMPTY_RESULT: ResolveAndPromoteResult = {
  resolved: false,
  sourcesPromoted: 0,
  subtitlesPromoted: 0,
  providers: [],
  complete: false,
  pendingProviders: [],
  sources: [],
  subtitles: [],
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
  /** Live snapshot: includes providers that settled after `first` resolved. */
  current(): ResolveAndPromoteResult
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
    const nativeLanguages = new Set<string>()
    const contributingProviders: string[] = []

    // Canonical code + src is the dedup key; unknown languages are dropped.
    const addSubtitle = (
      rawSubtitle: NormalizedSubtitleTrack,
      isNative: boolean
    ): void => {
      const subtitle = normalizeSubtitleTrack(rawSubtitle)
      if (subtitle === null) return
      if (!isNative && nativeLanguages.has(subtitle.language)) return
      const key = `${subtitle.language}\0${subtitle.src}`
      if (!subtitleByKey.has(key)) {
        subtitleByKey.set(key, subtitle)
        if (isNative) nativeLanguages.add(subtitle.language)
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
        addSubtitle(rawSubtitle, true)
      }
    }

    for (const entry of subtitleSettled) {
      if (entry.status !== 'fulfilled') continue
      for (const rawSubtitle of entry.value) {
        addSubtitle(rawSubtitle, false)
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
    let current = (): ResolveAndPromoteResult => EMPTY_RESULT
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
    // A caller awaits only one of the two; never leave the other unhandled.
    first.catch(() => undefined)
    full.catch(() => undefined)
    return { first, full, current: () => current() }
  }

  private async runResolve(
    request: ResolveAndPromoteRequest,
    signalFirst: (result: ResolveAndPromoteResult) => void,
    exposeSnapshot: (read: () => ResolveAndPromoteResult) => void
  ): Promise<ResolveAndPromoteResult> {
    const { db } = this
    let anilistId = request.anilistId
    let title = request.title
    let synonyms: readonly string[] = []
    let year: number | undefined
    let isAdult = false

    if (db !== null) {
      const context = await loadPreResolveContext(db, request)
      anilistId = context.anilistId ?? anilistId
      title = context.title ?? title
      synonyms = context.synonyms
      year = context.year
      isAdult = context.isAdult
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
    }

    const lookup: VideoProviderLookup = {
      anilistId: anilistId ?? null,
      malId: request.malId,
      episodeNumber: request.episodeNumber,
      title,
      ...(synonyms.length > 0 ? { synonyms: [...synonyms] } : {}),
      ...(year !== undefined ? { year } : {}),
      ...(isAdult ? { isAdult: true } : {}),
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
    const seenNativeSubtitles = new Set<string>()
    const seenExternalSubtitles = new Set<string>()
    const nativeLanguages = new Set<string>()
    let sourcesPromoted = 0
    const collectedSources: NormalizedVideoSource[] = []
    const collectedNativeSubtitles: NormalizedSubtitleTrack[] = []
    const collectedExternalSubtitles: NormalizedSubtitleTrack[] = []
    let signaled = false

    const effectiveSubtitles = (): NormalizedSubtitleTrack[] => [
      ...collectedNativeSubtitles,
      ...collectedExternalSubtitles.filter(
        (track) => !nativeLanguages.has(track.language)
      ),
    ]

    const snapshot = (): ResolveAndPromoteResult => {
      const subtitles = effectiveSubtitles()
      return {
        resolved: sourcesPromoted > 0,
        sourcesPromoted,
        subtitlesPromoted: subtitles.length,
        providers: [...contributing.entries()]
          .sort((a, b) => a[1] - b[1])
          .map(([id]) => id),
        complete: pending.size === 0 && pendingSubtitleCount === 0,
        pendingProviders: [...pending],
        sources: [...collectedSources],
        subtitles,
      }
    }
    exposeSnapshot(snapshot)

    const warn = (label: string, error: unknown): void => {
      console.warn(
        `[providers] ${label} failed: ${error instanceof Error ? error.message : String(error)}`
      )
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
        subtitles = dedupeSubtitles(result.subtitles, seenNativeSubtitles)
      } catch (error) {
        if (!(error instanceof ProviderDeadlineError)) {
          warn(provider.id, error)
        }
      }
      collectedSources.push(...sources)
      sourcesPromoted += sources.length
      for (const track of subtitles) {
        collectedNativeSubtitles.push(track)
        nativeLanguages.add(track.language)
      }
      pending.delete(provider.id)
      if (sources.length > 0) {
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
        subtitles = dedupeSubtitles(tracks, seenExternalSubtitles)
      } catch (error) {
        if (!(error instanceof ProviderDeadlineError)) {
          warn(`${provider.id} subtitles`, error)
        }
      }
      collectedExternalSubtitles.push(...subtitles)
      pendingSubtitleCount -= 1
    }

    await Promise.all([
      ...this.providers.map(settleVideo),
      ...this.subtitleProviders.map(settleSubtitle),
    ])

    return snapshot()
  }
}
