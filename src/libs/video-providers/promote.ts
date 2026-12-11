import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { anime, animeTitleSynonym } from '../../schemas/anime.js'
import { animeExternalIds } from '../../schemas/animeExternal.js'
import {
  episode,
  episodeSource,
  episodeSubtitle,
} from '../../schemas/episode.js'
import {
  normalizeSourceLanguages,
  normalizeSubtitleTrack,
} from './normalize-languages.js'
import type { NormalizedSubtitleTrack, NormalizedVideoSource } from './types.js'

const MAX_SYNONYMS = 10
const PLACEHOLDER_TITLE_RE = /^Episode \d+$/i

export interface PreResolveContext {
  readonly anilistId: number | undefined
  readonly title: string | undefined
  readonly synonyms: readonly string[]
  readonly episodeId: number | undefined
  readonly episodeNeedsMetadata: boolean
}

export interface PreResolveInput {
  readonly malId: number
  readonly episodeNumber: number
  readonly anilistId?: number
  readonly title?: string
  readonly episodeId?: number
}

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

/**
 * Runs the independent pre-resolve lookups (anilist id, anime title, synonyms,
 * episode row) concurrently. The synonyms table may not exist (`42P01`) and the
 * metadata check by episode id is best-effort; both are tolerated.
 */
export const loadPreResolveContext = async (
  db: NodePgDatabase,
  request: PreResolveInput
): Promise<PreResolveContext> => {
  const { malId, episodeNumber } = request

  const findAnilistId = async (): Promise<number | undefined> => {
    if (request.anilistId !== undefined) return request.anilistId
    const rows = await db
      .select({ anilistId: animeExternalIds.anilistId })
      .from(animeExternalIds)
      .where(eq(animeExternalIds.animeId, malId))
      .limit(1)
    return rows[0]?.anilistId ?? undefined
  }

  const findTitles = async (): Promise<{
    title: string | undefined
    english: string | undefined
  }> => {
    if (request.title !== undefined) {
      return { title: request.title, english: undefined }
    }
    const rows = await db
      .select({ title: anime.title, titleEnglish: anime.titleEnglish })
      .from(anime)
      .where(eq(anime.malId, malId))
      .limit(1)
    const row = rows[0]
    if (row === undefined) return { title: undefined, english: undefined }
    const title = row.title || row.titleEnglish || undefined
    const english =
      row.titleEnglish && row.titleEnglish !== title
        ? row.titleEnglish
        : undefined
    return { title, english }
  }

  const findSynonyms = async (): Promise<string[]> => {
    try {
      const rows = await db
        .select({ title: animeTitleSynonym.title })
        .from(animeTitleSynonym)
        .where(eq(animeTitleSynonym.animeId, malId))
        .limit(MAX_SYNONYMS)
      return rows.map((row) => row.title).filter((value) => Boolean(value))
    } catch (error) {
      if (!isUndefinedTableError(error)) throw error
      return []
    }
  }

  const findEpisode = async (): Promise<{
    id: number | undefined
    needsMetadata: boolean
  }> => {
    if (request.episodeId === undefined) {
      const rows = await db
        .select({
          id: episode.id,
          title: episode.title,
          synopsis: episode.synopsis,
        })
        .from(episode)
        .where(
          and(eq(episode.animeId, malId), eq(episode.number, episodeNumber))
        )
        .limit(1)
      const row = rows[0]
      return {
        id: row?.id,
        needsMetadata: row !== undefined && isEpisodeRowMissingMetadata(row),
      }
    }
    try {
      const rows = await db
        .select({ title: episode.title, synopsis: episode.synopsis })
        .from(episode)
        .where(eq(episode.id, request.episodeId))
        .limit(1)
      const row = rows[0]
      return {
        id: request.episodeId,
        needsMetadata: row !== undefined && isEpisodeRowMissingMetadata(row),
      }
    } catch {
      // Best-effort metadata check must never block video resolution
      return { id: request.episodeId, needsMetadata: false }
    }
  }

  const [anilistId, titles, synonymRows, episodeInfo] = await Promise.all([
    findAnilistId(),
    findTitles(),
    findSynonyms(),
    findEpisode(),
  ])

  const synonyms: string[] = []
  if (titles.english !== undefined) synonyms.push(titles.english)
  for (const value of synonymRows) {
    if (!synonyms.includes(value)) synonyms.push(value)
  }

  return {
    anilistId,
    title: titles.title,
    synonyms,
    episodeId: episodeInfo.id,
    episodeNeedsMetadata: episodeInfo.needsMetadata,
  }
}

/** Normalizes languages and keeps the lowest priority per `provider\0audio`. */
export const dedupeSources = (
  raw: readonly NormalizedVideoSource[]
): NormalizedVideoSource[] => {
  const best = new Map<string, NormalizedVideoSource>()
  for (const rawSource of raw) {
    const source = normalizeSourceLanguages(rawSource)
    const key = `${source.provider}\0${source.audio}`
    const existing = best.get(key)
    if (existing === undefined || source.priority < existing.priority) {
      best.set(key, source)
    }
  }
  return Array.from(best.values())
}

/**
 * Canonical code + src is the dedup key; unknown languages are dropped. `seen`
 * is shared across providers so later providers skip already-queued tracks.
 */
export const dedupeSubtitles = (
  raw: readonly NormalizedSubtitleTrack[],
  seen: Set<string>
): NormalizedSubtitleTrack[] => {
  const out: NormalizedSubtitleTrack[] = []
  for (const rawSubtitle of raw) {
    const subtitle = normalizeSubtitleTrack(rawSubtitle)
    if (subtitle === null) continue
    const key = `${subtitle.language}\0${subtitle.src}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(subtitle)
  }
  return out
}

const excluded = (column: { name: string }) =>
  sql`excluded.${sql.identifier(column.name)}`

/** One batched `INSERT … ON CONFLICT (episode_id, provider, audio) DO UPDATE`. */
export const upsertSources = async (
  db: NodePgDatabase,
  episodeId: number,
  sources: readonly NormalizedVideoSource[]
): Promise<void> => {
  if (sources.length === 0) return
  const rows = sources.map((source) => ({
    episodeId,
    src: source.src,
    provider: source.provider,
    serverName: source.serverName,
    format: source.format,
    quality: source.quality,
    audio: source.audio,
    headers: source.headers ? { ...source.headers } : null,
    priority: source.priority,
    audioLanguage: source.audioLanguage,
    hardsubLanguage: source.hardsubLanguage,
  }))
  await db
    .insert(episodeSource)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        episodeSource.episodeId,
        episodeSource.provider,
        episodeSource.audio,
      ],
      set: {
        src: excluded(episodeSource.src),
        serverName: excluded(episodeSource.serverName),
        format: excluded(episodeSource.format),
        quality: excluded(episodeSource.quality),
        headers: excluded(episodeSource.headers),
        priority: excluded(episodeSource.priority),
        audioLanguage: excluded(episodeSource.audioLanguage),
        hardsubLanguage: excluded(episodeSource.hardsubLanguage),
      },
    })
}

/** One batched `INSERT … ON CONFLICT DO NOTHING`. */
export const upsertSubtitles = async (
  db: NodePgDatabase,
  episodeId: number,
  subtitles: readonly NormalizedSubtitleTrack[]
): Promise<void> => {
  if (subtitles.length === 0) return
  await db
    .insert(episodeSubtitle)
    .values(
      subtitles.map((subtitle) => ({
        episodeId,
        language: subtitle.language,
        src: subtitle.src,
      }))
    )
    .onConflictDoNothing({
      target: [
        episodeSubtitle.episodeId,
        episodeSubtitle.language,
        episodeSubtitle.src,
      ],
    })
}
