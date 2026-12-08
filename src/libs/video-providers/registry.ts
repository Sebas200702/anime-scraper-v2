import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { anime } from '../../schemas/anime.js'
import { animeExternalIds } from '../../schemas/animeExternal.js'
import {
  episode,
  episodeSource,
  episodeSubtitle,
} from '../../schemas/episode.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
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

export class ProviderRegistry {
  readonly providers: readonly VideoSourceProvider[]
  private readonly db: NodePgDatabase | null

  constructor(
    providers: readonly VideoSourceProvider[],
    db: NodePgDatabase | null = null
  ) {
    this.providers = [...providers]
    this.db = db
  }

  get providerIds(): readonly string[] {
    return this.providers.map((provider) => provider.id)
  }

  async resolveAll(lookup: VideoProviderLookup): Promise<ResolveAllResult> {
    const settled = await Promise.allSettled(
      this.providers.map(async (provider) => ({
        id: provider.id,
        result: await provider.resolveEpisode(lookup),
      }))
    )

    const bestSourceByKey = new Map<string, NormalizedVideoSource>()
    const subtitleByKey = new Map<string, NormalizedSubtitleTrack>()
    const contributingProviders: string[] = []

    for (const entry of settled) {
      if (entry.status !== 'fulfilled') continue
      const { id, result } = entry.value

      if (result.sources.length > 0) {
        contributingProviders.push(id)
      }

      for (const source of result.sources) {
        const key = `${source.provider}\0${source.audio}`
        const existing = bestSourceByKey.get(key)
        if (existing === undefined || source.priority < existing.priority) {
          bestSourceByKey.set(key, source)
        }
      }

      for (const subtitle of result.subtitles) {
        const key = `${subtitle.language}\0${subtitle.src}`
        if (!subtitleByKey.has(key)) {
          subtitleByKey.set(key, subtitle)
        }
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
        }
      }

      if (episodeId === undefined) {
        const episodeRows = await this.db
          .select({ id: episode.id })
          .from(episode)
          .where(
            and(
              eq(episode.animeId, request.malId),
              eq(episode.number, request.episodeNumber)
            )
          )
          .limit(1)
        episodeId = episodeRows[0]?.id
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
      anilistId: anilistId ?? 0,
      malId: request.malId,
      episodeNumber: request.episodeNumber,
      title,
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
