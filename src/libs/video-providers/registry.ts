import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { anime, animeTitleSynonym } from '../../schemas/anime.js'
import { animeExternalIds } from '../../schemas/animeExternal.js'
import {
  episode,
  episodeSource,
  episodeSubtitle,
} from '../../schemas/episode.js'
import { enrichAnimeEpisodesFromAniZip } from '../episodes/anizip-enrich.js'
import {
  normalizeSourceLanguages,
  normalizeSubtitleTrack,
} from './normalize-languages.js'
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
}

const MAX_SYNONYMS = 10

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
const PLACEHOLDER_TITLE_RE = /^Episode \d+$/i

const isEpisodeRowMissingMetadata = (row: {
  title?: string | null
  synopsis?: string | null
}): boolean => {
  const missingTitle =
    typeof row.title === 'string' &&
    (row.title.trim().length === 0 ||
      PLACEHOLDER_TITLE_RE.test(row.title.trim()))
  const missingSynopsis =
    row.synopsis === null ||
    (typeof row.synopsis === 'string' && row.synopsis.trim().length === 0)
  return missingTitle || missingSynopsis
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const isUndefinedTableError = (error: unknown): boolean => {
  const rec = asRecord(error)
  if (rec === null) return false
  if (rec.code === '42P01') return true
  const cause = asRecord(rec.cause)
  return cause !== null && cause.code === '42P01'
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
    request: ResolveAndPromoteRequest
  ): Promise<ResolveAndPromoteResult> {
    let anilistId = request.anilistId
    let title = request.title
    let episodeId = request.episodeId
    const synonyms: string[] = []

    if (this.db !== null) {
      if (anilistId === undefined) {
        const extRows = await this.db
          .select({ anilistId: animeExternalIds.anilistId })
          .from(animeExternalIds)
          .where(eq(animeExternalIds.animeId, request.malId))
          .limit(1)
        const foundAnilist = extRows[0]?.anilistId
        if (foundAnilist !== null && foundAnilist !== undefined) {
          anilistId = foundAnilist
        }
      }

      if (title === undefined) {
        const animeRows = await this.db
          .select({
            title: anime.title,
            titleEnglish: anime.titleEnglish,
          })
          .from(anime)
          .where(eq(anime.malId, request.malId))
          .limit(1)
        const animeRow = animeRows[0]
        if (animeRow !== undefined) {
          title = animeRow.title || animeRow.titleEnglish || undefined
          if (animeRow.titleEnglish && animeRow.titleEnglish !== title) {
            synonyms.push(animeRow.titleEnglish)
          }
        }
      }

      try {
        const synonymRows = await this.db
          .select({ title: animeTitleSynonym.title })
          .from(animeTitleSynonym)
          .where(eq(animeTitleSynonym.animeId, request.malId))
          .limit(MAX_SYNONYMS)
        for (const row of synonymRows) {
          if (row.title && !synonyms.includes(row.title)) {
            synonyms.push(row.title)
          }
        }
      } catch (error) {
        if (!isUndefinedTableError(error)) {
          throw error
        }
      }

      let episodeNeedsMetadata = false
      if (episodeId === undefined) {
        const episodeRows = await this.db
          .select({
            id: episode.id,
            title: episode.title,
            synopsis: episode.synopsis,
          })
          .from(episode)
          .where(
            and(
              eq(episode.animeId, request.malId),
              eq(episode.number, request.episodeNumber)
            )
          )
          .limit(1)
        const episodeRow = episodeRows[0]
        episodeId = episodeRow?.id
        if (episodeRow !== undefined) {
          episodeNeedsMetadata = isEpisodeRowMissingMetadata(episodeRow)
        }
      } else {
        try {
          const episodeRows = await this.db
            .select({
              title: episode.title,
              synopsis: episode.synopsis,
            })
            .from(episode)
            .where(eq(episode.id, episodeId))
            .limit(1)
          const episodeRow = episodeRows[0]
          if (episodeRow !== undefined) {
            episodeNeedsMetadata = isEpisodeRowMissingMetadata(episodeRow)
          }
        } catch {
          // Best-effort metadata check must never block video resolution
        }
      }

      if (episodeNeedsMetadata && !this.enrichInFlight.has(request.malId)) {
        this.enrichInFlight.add(request.malId)
        void enrichAnimeEpisodesFromAniZip(this.db, request.malId)
          .catch(() => {})
          .finally(() => {
            this.enrichInFlight.delete(request.malId)
          })
      }
    }

    if (this.db !== null && episodeId === undefined) {
      return {
        resolved: false,
        sourcesPromoted: 0,
        subtitlesPromoted: 0,
        providers: [],
      }
    }

    const { sources, subtitles, providers } = await this.resolveAll({
      anilistId: anilistId ?? null,
      malId: request.malId,
      episodeNumber: request.episodeNumber,
      title,
      ...(synonyms.length > 0 ? { synonyms } : {}),
    })

    if (sources.length === 0) {
      return {
        resolved: false,
        sourcesPromoted: 0,
        subtitlesPromoted: 0,
        providers: [],
      }
    }

    let sourcesPromoted = 0
    let subtitlesPromoted = 0

    if (this.db !== null && episodeId !== undefined) {
      for (const source of sources) {
        const headers = source.headers ? { ...source.headers } : null
        await this.db
          .insert(episodeSource)
          .values({
            episodeId,
            src: source.src,
            provider: source.provider,
            serverName: source.serverName,
            format: source.format,
            quality: source.quality,
            audio: source.audio,
            headers,
            priority: source.priority,
            audioLanguage: source.audioLanguage,
            hardsubLanguage: source.hardsubLanguage,
          })
          .onConflictDoUpdate({
            target: [
              episodeSource.episodeId,
              episodeSource.provider,
              episodeSource.audio,
            ],
            set: {
              src: source.src,
              serverName: source.serverName,
              format: source.format,
              quality: source.quality,
              headers,
              priority: source.priority,
              audioLanguage: source.audioLanguage,
              hardsubLanguage: source.hardsubLanguage,
            },
          })
        sourcesPromoted += 1
      }

      for (const subtitle of subtitles) {
        await this.db
          .insert(episodeSubtitle)
          .values({
            episodeId,
            language: subtitle.language,
            src: subtitle.src,
          })
          .onConflictDoNothing({
            target: [
              episodeSubtitle.episodeId,
              episodeSubtitle.language,
              episodeSubtitle.src,
            ],
          })
        subtitlesPromoted += 1
      }
    } else {
      sourcesPromoted = sources.length
      subtitlesPromoted = subtitles.length
    }

    return {
      resolved: sourcesPromoted > 0,
      sourcesPromoted,
      subtitlesPromoted,
      providers,
    }
  }
}
