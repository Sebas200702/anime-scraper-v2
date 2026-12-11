import { and, asc, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { anime } from '../../schemas/anime.js'
import { animeExternalIds } from '../../schemas/animeExternal.js'
import {
  episode,
  episodeSource,
  episodeSubtitle,
} from '../../schemas/episode.js'
import {
  miruroEpisode,
  miruroEpisodeSubtitle,
  miruroTitle,
} from '../../schemas/miruro.js'
import { canonicalizeLanguage } from '../languages/canonical.js'
import type {
  EpisodeSourceInsert,
  EpisodeSubtitleInsert,
  MiruroEpisodeRow,
  MiruroEpisodeSubtitleRow,
  MiruroPromoteOptions,
  MiruroPromoteReport,
  MiruroTitleRow,
  MissingMiruroEpisode,
  UnresolvedMiruroTitle,
} from './miruro-types.js'

/**
 * Deterministic comparator for collapsing multiple `miruro_episode` server rows
 * that share the same `(episodeNumber, provider, audio)` key:
 * 1. lowest `priority` ASC
 * 2. non-null `serverName` preferred
 * 3. newest `fetchedAt` DESC
 * 4. lowest `id` ASC
 */
const compareSourceCandidates = (
  a: MiruroEpisodeRow,
  b: MiruroEpisodeRow
): number => {
  if (a.priority !== b.priority) {
    return a.priority - b.priority
  }
  const aHasServer = a.serverName !== null
  const bHasServer = b.serverName !== null
  if (aHasServer !== bHasServer) {
    return aHasServer ? -1 : 1
  }
  const aTime = a.fetchedAt.getTime()
  const bTime = b.fetchedAt.getTime()
  if (aTime !== bTime) {
    return bTime - aTime
  }
  return a.id - b.id
}

/**
 * Collapses multiple `miruro_episode` server rows sharing the same
 * `(episodeNumber, provider, audio)` into a single deterministic winner per
 * group, matching `episode_source`'s `(episodeId, provider, audio)` unique key.
 */
export const selectBestSourcesPerProviderAudio = (
  rows: readonly MiruroEpisodeRow[]
): MiruroEpisodeRow[] => {
  if (rows.length === 0) return []

  const bestByKey = new Map<string, MiruroEpisodeRow>()
  for (const row of rows) {
    const key = `${row.episodeNumber}\0${row.provider}\0${row.audio}`
    const current = bestByKey.get(key)
    if (current === undefined || compareSourceCandidates(row, current) < 0) {
      bestByKey.set(key, row)
    }
  }

  return Array.from(bestByKey.values()).sort((a, b) => {
    if (a.episodeNumber !== b.episodeNumber) {
      return a.episodeNumber - b.episodeNumber
    }
    if (a.provider !== b.provider) {
      return a.provider < b.provider ? -1 : 1
    }
    if (a.audio !== b.audio) {
      return a.audio < b.audio ? -1 : 1
    }
    return a.id - b.id
  })
}

/**
 * Default provider ranking for Miruro sources (lower number = higher priority
 * in `anidev`'s `ORDER BY priority ASC, id ASC`). `sun` is Miruro's default
 * status provider and rides the verified keeply proxy path, so it wins over
 * secondary providers when a row carries the default priority (100).
 */
export const DEFAULT_SOURCE_PRIORITY = 100

export const MIRURO_PROVIDER_PRIORITY: Readonly<Record<string, number>> = {
  sun: 10,
  hop: 40,
  bee: 50,
  // Demoted while its upstream origin is down (playback audit): it must sort
  // after every other Miruro provider and every direct source.
  knob: 200,
}

/** Spoken language of a Miruro stream: `sub` keeps the Japanese audio, `dub` is English. */
export const MIRURO_AUDIO_LANGUAGE: Readonly<Record<'sub' | 'dub', string>> = {
  sub: 'ja',
  dub: 'en',
}

/**
 * Resolves the effective promotion priority for a Miruro source row.
 * Preserves explicit non-default priorities; applies provider defaults when
 * the staged row still holds {@linkcode DEFAULT_SOURCE_PRIORITY}.
 */
export const resolveEffectivePriority = (
  provider: string,
  stagedPriority: number
): number => {
  if (stagedPriority !== DEFAULT_SOURCE_PRIORITY) {
    return stagedPriority
  }
  return MIRURO_PROVIDER_PRIORITY[provider] ?? stagedPriority
}

/**
 * Maps a winning `miruro_episode` row to an `episode_source` insert payload.
 * `sealedSrc` is written verbatim into `src` — never unsealed.
 */
export const mapMiruroEpisodeToSource = (
  row: MiruroEpisodeRow,
  episodeId: number
): EpisodeSourceInsert => ({
  episodeId,
  src: row.sealedSrc,
  provider: row.provider,
  serverName: row.serverName,
  format: row.format,
  quality: row.quality,
  audio: row.audio,
  headers: row.headers,
  priority: resolveEffectivePriority(row.provider, row.priority),
  audioLanguage: MIRURO_AUDIO_LANGUAGE[row.audio as 'sub' | 'dub'] ?? null,
  hardsubLanguage: null,
})

/**
 * Maps a `miruro_episode_subtitle` row to an `episode_subtitle` insert payload
 * with the canonical language code (same util as `ProviderRegistry`).
 * Returns null for unknown codes: the track is dropped. Staged rows carry no
 * upstream label, so label-dependent truncations such as `po` are unknown here.
 */
export const mapMiruroSubtitleToEpisodeSubtitle = (
  row: MiruroEpisodeSubtitleRow,
  episodeId: number
): EpisodeSubtitleInsert | null => {
  const canonical = canonicalizeLanguage(row.language)
  if (canonical === null) return null
  return { episodeId, language: canonical.code, src: row.src }
}

export interface ResolvedTitleAnime {
  readonly animeId: number
  readonly matchedBy: 'anilist_id' | 'mal_id'
}

/**
 * Resolves a `miruro_title` to a catalog `anime.mal_id`:
 * 1. Primary: `miruro_title.anilist_id = anime_external_ids.anilist_id` (S2).
 * 2. Fallback: `miruro_title.mal_id = anime.mal_id` when `mal_id` is non-null.
 * 3. Otherwise `null` (caller reports as unresolved).
 */
export const resolveTitleAnimeId = (
  title: Pick<MiruroTitleRow, 'anilistId' | 'malId'>,
  anilistToAnimeId: ReadonlyMap<number, number>,
  existingMalIds: ReadonlySet<number>
): ResolvedTitleAnime | null => {
  const byAnilist = anilistToAnimeId.get(title.anilistId)
  if (byAnilist !== undefined) {
    return { animeId: byAnilist, matchedBy: 'anilist_id' }
  }
  if (title.malId !== null && existingMalIds.has(title.malId)) {
    return { animeId: title.malId, matchedBy: 'mal_id' }
  }
  return null
}

const loadMiruroTitles = async <TSchema extends Record<string, unknown>>(
  database: NodePgDatabase<TSchema>,
  options: MiruroPromoteOptions
): Promise<MiruroTitleRow[]> => {
  const conditions = []
  if (options.token !== undefined) {
    conditions.push(eq(miruroTitle.token, options.token))
  }
  if (options.anilistId !== undefined) {
    conditions.push(eq(miruroTitle.anilistId, options.anilistId))
  }

  const baseQuery = database
    .select()
    .from(miruroTitle)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(miruroTitle.id))

  if (options.limit !== undefined) {
    return baseQuery.limit(options.limit)
  }
  return baseQuery
}

const loadResolutionIndexes = async <TSchema extends Record<string, unknown>>(
  database: NodePgDatabase<TSchema>,
  titles: readonly MiruroTitleRow[]
): Promise<{
  anilistToAnimeId: Map<number, number>
  existingMalIds: Set<number>
}> => {
  const anilistIds = Array.from(new Set(titles.map((t) => t.anilistId)))
  const malIds = Array.from(
    new Set(
      titles.map((t) => t.malId).filter((id): id is number => id !== null)
    )
  )

  const anilistToAnimeId = new Map<number, number>()
  if (anilistIds.length > 0) {
    const extRows = await database
      .select({
        animeId: animeExternalIds.animeId,
        anilistId: animeExternalIds.anilistId,
      })
      .from(animeExternalIds)
      .where(inArray(animeExternalIds.anilistId, anilistIds))
      .orderBy(asc(animeExternalIds.animeId))

    for (const row of extRows) {
      if (row.anilistId !== null && !anilistToAnimeId.has(row.anilistId)) {
        anilistToAnimeId.set(row.anilistId, row.animeId)
      }
    }
  }

  const existingMalIds = new Set<number>()
  if (malIds.length > 0) {
    const animeRows = await database
      .select({ malId: anime.malId })
      .from(anime)
      .where(inArray(anime.malId, malIds))
    for (const row of animeRows) {
      existingMalIds.add(row.malId)
    }
  }

  return { anilistToAnimeId, existingMalIds }
}

/**
 * Promotes staged Miruro video sources (`miruro_episode`) and subtitles
 * (`miruro_episode_subtitle`) into the mirrored catalog tables
 * (`episode_source` and `episode_subtitle`).
 */
export const promoteMiruroToCatalog = async <
  TSchema extends Record<string, unknown> = Record<string, never>,
>(
  database: NodePgDatabase<TSchema>,
  options: MiruroPromoteOptions = {}
): Promise<MiruroPromoteReport> => {
  const dry = options.dry ?? false
  const createMissingEpisodes = options.createMissingEpisodes ?? false

  const titles = await loadMiruroTitles(database, options)
  if (titles.length === 0) {
    return {
      dry,
      scannedTitles: 0,
      matchedTitles: 0,
      matchedByAnilistId: 0,
      matchedByMalId: 0,
      promotedSources: 0,
      promotedSubtitles: 0,
      collapsedDuplicateServers: 0,
      createdEpisodes: 0,
      missingAnime: [],
      missingEpisodes: [],
    }
  }

  const { anilistToAnimeId, existingMalIds } = await loadResolutionIndexes(
    database,
    titles
  )

  let matchedTitles = 0
  let matchedByAnilistId = 0
  let matchedByMalId = 0
  let promotedSources = 0
  let promotedSubtitles = 0
  let collapsedDuplicateServers = 0
  let createdEpisodes = 0
  const missingAnime: UnresolvedMiruroTitle[] = []
  const missingEpisodes: MissingMiruroEpisode[] = []

  for (const title of titles) {
    const resolved = resolveTitleAnimeId(
      title,
      anilistToAnimeId,
      existingMalIds
    )
    if (resolved === null) {
      missingAnime.push({
        token: title.token,
        slug: title.slug,
        anilistId: title.anilistId,
        malId: title.malId,
      })
      continue
    }

    matchedTitles += 1
    if (resolved.matchedBy === 'anilist_id') {
      matchedByAnilistId += 1
    } else {
      matchedByMalId += 1
    }

    const [stagedSources, stagedSubtitles] = await Promise.all([
      database
        .select()
        .from(miruroEpisode)
        .where(eq(miruroEpisode.token, title.token)),
      database
        .select()
        .from(miruroEpisodeSubtitle)
        .where(eq(miruroEpisodeSubtitle.token, title.token)),
    ])

    const episodeNumbers = Array.from(
      new Set([
        ...stagedSources.map((s) => s.episodeNumber),
        ...stagedSubtitles.map((s) => s.episodeNumber),
      ])
    ).sort((a, b) => a - b)

    if (episodeNumbers.length === 0) continue

    const existingEpisodes = await database
      .select({ id: episode.id, number: episode.number })
      .from(episode)
      .where(
        and(
          eq(episode.animeId, resolved.animeId),
          inArray(episode.number, episodeNumbers)
        )
      )

    const episodeIdByNumber = new Map<number, number>()
    for (const ep of existingEpisodes) {
      episodeIdByNumber.set(ep.number, ep.id)
    }

    const missingNumbers = episodeNumbers.filter(
      (num) => !episodeIdByNumber.has(num)
    )

    if (missingNumbers.length > 0) {
      if (createMissingEpisodes) {
        if (dry) {
          createdEpisodes += missingNumbers.length
          for (const num of missingNumbers) {
            episodeIdByNumber.set(num, -num)
          }
        } else {
          const inserted = await database
            .insert(episode)
            .values(
              missingNumbers.map((num) => ({
                animeId: resolved.animeId,
                number: num,
                title: `Episode ${num}`,
              }))
            )
            .onConflictDoNothing({
              target: [episode.animeId, episode.number],
            })
            .returning({ id: episode.id, number: episode.number })

          createdEpisodes += inserted.length
          for (const ep of inserted) {
            episodeIdByNumber.set(ep.number, ep.id)
          }

          // Re-query any rows that hit a concurrent conflict so their IDs are known.
          const stillMissing = missingNumbers.filter(
            (num) => !episodeIdByNumber.has(num)
          )
          if (stillMissing.length > 0) {
            const conflicted = await database
              .select({ id: episode.id, number: episode.number })
              .from(episode)
              .where(
                and(
                  eq(episode.animeId, resolved.animeId),
                  inArray(episode.number, stillMissing)
                )
              )
            for (const ep of conflicted) {
              episodeIdByNumber.set(ep.number, ep.id)
            }
          }
        }
      } else {
        for (const num of missingNumbers) {
          missingEpisodes.push({
            token: title.token,
            slug: title.slug,
            animeId: resolved.animeId,
            episodeNumber: num,
          })
        }
      }
    }

    const matchedSourceRows = stagedSources.filter((row) =>
      episodeIdByNumber.has(row.episodeNumber)
    )
    const winningSources = selectBestSourcesPerProviderAudio(matchedSourceRows)
    collapsedDuplicateServers +=
      matchedSourceRows.length - winningSources.length

    for (const winner of winningSources) {
      const episodeId = episodeIdByNumber.get(winner.episodeNumber)
      if (episodeId === undefined) continue
      const payload = mapMiruroEpisodeToSource(winner, episodeId)
      if (!dry) {
        await database
          .insert(episodeSource)
          .values(payload)
          .onConflictDoUpdate({
            target: [
              episodeSource.episodeId,
              episodeSource.provider,
              episodeSource.audio,
            ],
            set: {
              src: payload.src,
              serverName: payload.serverName,
              format: payload.format,
              quality: payload.quality,
              headers: payload.headers,
              priority: payload.priority,
              audioLanguage: payload.audioLanguage,
              hardsubLanguage: payload.hardsubLanguage,
            },
          })
      }
      promotedSources += 1
    }

    const seenSubKeys = new Set<string>()
    for (const sub of stagedSubtitles) {
      const episodeId = episodeIdByNumber.get(sub.episodeNumber)
      if (episodeId === undefined) continue
      const payload = mapMiruroSubtitleToEpisodeSubtitle(sub, episodeId)
      if (payload === null) continue
      const key = `${episodeId}\0${payload.language}\0${sub.src}`
      if (seenSubKeys.has(key)) continue
      seenSubKeys.add(key)

      if (!dry) {
        await database
          .insert(episodeSubtitle)
          .values(payload)
          .onConflictDoNothing({
            target: [
              episodeSubtitle.episodeId,
              episodeSubtitle.language,
              episodeSubtitle.src,
            ],
          })
      }
      promotedSubtitles += 1
    }
  }

  return {
    dry,
    scannedTitles: titles.length,
    matchedTitles,
    matchedByAnilistId,
    matchedByMalId,
    promotedSources,
    promotedSubtitles,
    collapsedDuplicateServers,
    createdEpisodes,
    missingAnime,
    missingEpisodes,
  }
}
