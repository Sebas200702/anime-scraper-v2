import { eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { anime } from '../../schemas/anime.js'
import { episode } from '../../schemas/episode.js'
import { episodeMedia } from '../../schemas/media.js'
import { isRealImageUrl } from '../../shared/imagePlaceholders.js'
import {
  type MappingCheck,
  checkAnizipMapping,
} from '../artworkGate/mappingCheck.js'

export const DEFAULT_ANIZIP_BASE_URL = 'https://api.ani.zip'
const DEFAULT_TIMEOUT_MS = 8_000
const THUMBNAIL_BATCH_SIZE = 500
const NUMERIC_KEY_RE = /^\d+$/
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/
const PLACEHOLDER_TITLE_RE = /^Episode \d+$/i

export interface AniZipEpisodeMeta {
  readonly number: number
  readonly title: string | null
  readonly synopsis: string | null
  readonly aired: string | null
  readonly duration: string | null
  readonly image: string | null
}

export interface ExistingEpisodeMeta {
  readonly title: string | null
  readonly synopsis: string | null
  readonly aired: string | null
  readonly duration: string | null
}

export interface EpisodeMetadataUpdate {
  title?: string
  synopsis?: string
  aired?: string
  duration?: string
}

/** Anime airing range (ISO `YYYY-MM-DD...` strings or Dates), either end nullable. */
export interface AnimeAiredRange {
  readonly from: string | Date | null
  readonly to: string | Date | null
}

export interface MetadataFixOptions {
  readonly forceOverwrite?: boolean
  /** Used by non-force mode to judge whether a stored `aired` is implausible. */
  readonly animeAired?: AnimeAiredRange
}

/** A stored episode date this far outside the anime range counts as wrong. */
const AIRED_TOLERANCE_DAYS = 31
const DAY_MS = 86_400_000

export interface EnrichAniZipOptions {
  readonly fetchImpl?: typeof fetch
  readonly baseUrl?: string
  readonly createMissingEpisodes?: boolean
  readonly forceOverwrite?: boolean
  readonly dryRun?: boolean
  readonly timeoutMs?: number
  readonly mappingCheck?: MappingCheck
}

export interface EnrichAniZipResult {
  readonly ok: boolean
  readonly malId: number
  readonly totalParsed: number
  readonly updatedEpisodes: number
  readonly insertedEpisodes: number
  readonly insertedThumbnails: number
  readonly error?: string
  /** The mapping points to another title: nothing was stored. */
  readonly foreignMapping?: true
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const cleanTitle = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const normalized = value.replace(/`/g, "'").trim()
  return normalized.length > 0 ? normalized : null
}

const extractTitle = (titleField: unknown): string | null => {
  const titleObj = asRecord(titleField)
  if (titleObj === null) return null
  return (
    cleanTitle(titleObj.en) ??
    cleanTitle(titleObj['x-jat']) ??
    cleanTitle(titleObj.ja) ??
    null
  )
}

const extractSynopsis = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

const extractIsoDate = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!ISO_DATE_PREFIX_RE.test(trimmed)) return null
  return trimmed.slice(0, 10)
}

const extractDuration = (runtime: unknown, length: unknown): string | null => {
  for (const candidate of [runtime, length]) {
    if (
      typeof candidate === 'number' &&
      Number.isFinite(candidate) &&
      candidate > 0
    ) {
      return `${Math.round(candidate)} min`
    }
  }
  return null
}

const extractHttpsImage = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed.startsWith('https://')) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' ? trimmed : null
  } catch {
    return null
  }
}

export const parseAniZipEpisodes = (payload: unknown): AniZipEpisodeMeta[] => {
  const root = asRecord(payload)
  if (root === null) return []

  const episodesObj = asRecord(root.episodes)
  if (episodesObj === null) return []

  const parsed: AniZipEpisodeMeta[] = []
  for (const [key, rawEntry] of Object.entries(episodesObj)) {
    if (!NUMERIC_KEY_RE.test(key)) continue
    const episodeNumber = Number.parseInt(key, 10)
    if (!Number.isSafeInteger(episodeNumber) || episodeNumber <= 0) continue

    const entry = asRecord(rawEntry)
    if (entry === null) continue

    parsed.push({
      number: episodeNumber,
      title: extractTitle(entry.title),
      synopsis: extractSynopsis(entry.overview),
      aired: extractIsoDate(entry.airDate ?? entry.airdate),
      duration: extractDuration(entry.runtime, entry.length),
      image: extractHttpsImage(entry.image),
    })
  }

  parsed.sort((a, b) => a.number - b.number)
  return parsed
}

const isMissingOrPlaceholderTitle = (title: string | null): boolean => {
  if (title === null) return true
  const trimmed = title.trim()
  return trimmed.length === 0 || PLACEHOLDER_TITLE_RE.test(trimmed)
}

const toDayMs = (value: string | Date | null | undefined): number | null => {
  if (value === null || value === undefined) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : Date.UTC(
          value.getUTCFullYear(),
          value.getUTCMonth(),
          value.getUTCDate()
        )
  }
  if (!ISO_DATE_PREFIX_RE.test(value.trim())) return null
  const ms = Date.parse(`${value.trim().slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(ms) ? null : ms
}

/** `aired_to` of Jan 1 means "that year" (AniList-style year-only dates). */
const toRangeEndMs = (
  value: string | Date | null | undefined
): number | null => {
  const ms = toDayMs(value)
  if (ms === null) return null
  const date = new Date(ms)
  return date.getUTCMonth() === 0 && date.getUTCDate() === 1
    ? Date.UTC(date.getUTCFullYear(), 11, 31)
    : ms
}

const isAiredOutsideRange = (
  stored: string,
  range: AnimeAiredRange | undefined
): boolean => {
  const storedMs = toDayMs(stored)
  if (storedMs === null) return true
  if (range === undefined) return false
  const fromMs = toDayMs(range.from)
  const toMs = toRangeEndMs(range.to)
  const tolerance = AIRED_TOLERANCE_DAYS * DAY_MS
  if (fromMs !== null && storedMs < fromMs - tolerance) return true
  if (toMs !== null && storedMs > toMs + tolerance) return true
  return false
}

const isBlank = (value: string | null): boolean =>
  value === null || value.trim().length === 0

export const computeEpisodeUpdate = (
  existing: ExistingEpisodeMeta,
  incoming: AniZipEpisodeMeta,
  options?: MetadataFixOptions
): EpisodeMetadataUpdate => {
  const forceOverwrite = options?.forceOverwrite === true
  const patch: EpisodeMetadataUpdate = {}

  if (
    incoming.title !== null &&
    (forceOverwrite || isMissingOrPlaceholderTitle(existing.title)) &&
    existing.title !== incoming.title
  ) {
    patch.title = incoming.title
  }

  if (
    incoming.synopsis !== null &&
    (forceOverwrite || isBlank(existing.synopsis)) &&
    existing.synopsis !== incoming.synopsis
  ) {
    patch.synopsis = incoming.synopsis
  }

  if (
    incoming.aired !== null &&
    ISO_DATE_PREFIX_RE.test(incoming.aired) &&
    existing.aired?.trim() !== incoming.aired &&
    (forceOverwrite ||
      isBlank(existing.aired) ||
      isAiredOutsideRange(existing.aired?.trim() ?? '', options?.animeAired))
  ) {
    patch.aired = incoming.aired
  }

  if (
    incoming.duration !== null &&
    (forceOverwrite || isBlank(existing.duration)) &&
    existing.duration !== incoming.duration
  ) {
    patch.duration = incoming.duration
  }

  return patch
}

export const needsMetadataFix = (
  existing: ExistingEpisodeMeta,
  incoming: AniZipEpisodeMeta,
  options?: MetadataFixOptions
): boolean =>
  Object.keys(computeEpisodeUpdate(existing, incoming, options)).length > 0

export const enrichAnimeEpisodesFromAniZip = async <
  TSchema extends Record<string, unknown> = Record<string, never>,
>(
  database: NodePgDatabase<TSchema>,
  malId: number,
  options?: EnrichAniZipOptions
): Promise<EnrichAniZipResult> => {
  const fetchImpl = options?.fetchImpl ?? fetch
  const baseUrl = (options?.baseUrl ?? DEFAULT_ANIZIP_BASE_URL).replace(
    /\/+$/,
    ''
  )
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const createMissingEpisodes = options?.createMissingEpisodes === true
  const forceOverwrite = options?.forceOverwrite === true
  const dryRun = options?.dryRun === true

  let payload: unknown
  try {
    const url = `${baseUrl}/mappings?mal_id=${malId}`
    let response: Response | undefined
    for (let attempt = 0; attempt < 4; attempt += 1) {
      response = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (response.status !== 429 || attempt === 3) break
      const retryAfterSec = Number.parseInt(
        response.headers.get('retry-after') ?? '',
        10
      )
      const waitMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 30_000)
          : 2_000 * 2 ** attempt
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }

    if (!response || !response.ok) {
      return {
        ok: false,
        malId,
        totalParsed: 0,
        updatedEpisodes: 0,
        insertedEpisodes: 0,
        insertedThumbnails: 0,
        error: `AniZip HTTP ${response?.status ?? 'unknown'}`,
      }
    }

    payload = await response.json()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      malId,
      totalParsed: 0,
      updatedEpisodes: 0,
      insertedEpisodes: 0,
      insertedThumbnails: 0,
      error: message,
    }
  }

  const parsedEpisodes = parseAniZipEpisodes(payload)
  if (parsedEpisodes.length === 0) {
    return {
      ok: true,
      malId,
      totalParsed: 0,
      updatedEpisodes: 0,
      insertedEpisodes: 0,
      insertedThumbnails: 0,
    }
  }

  const mappingCheck = options?.mappingCheck ?? checkAnizipMapping
  if ((await mappingCheck(malId, payload)) === 'foreign') {
    return {
      ok: true,
      malId,
      totalParsed: parsedEpisodes.length,
      updatedEpisodes: 0,
      insertedEpisodes: 0,
      insertedThumbnails: 0,
      foreignMapping: true,
    }
  }

  const existingRows = await database
    .select({
      id: episode.id,
      number: episode.number,
      title: episode.title,
      synopsis: episode.synopsis,
      aired: episode.aired,
      duration: episode.duration,
    })
    .from(episode)
    .where(eq(episode.animeId, malId))

  const [animeRow] = await database
    .select({ from: anime.airedFrom, to: anime.airedTo })
    .from(anime)
    .where(eq(anime.malId, malId))
  const animeAired: AnimeAiredRange | undefined =
    animeRow === undefined
      ? undefined
      : { from: animeRow.from ?? null, to: animeRow.to ?? null }

  const existingByNumber = new Map(existingRows.map((row) => [row.number, row]))

  let updatedEpisodes = 0
  let insertedEpisodes = 0
  const thumbnailsToInsert: Array<{
    episodeId: number
    mediaType: 'thumbnail'
    src: string
    source: 'anizip'
    priority: number
  }> = []

  for (const meta of parsedEpisodes) {
    const existing = existingByNumber.get(meta.number)

    if (existing !== undefined) {
      const patch = computeEpisodeUpdate(existing, meta, {
        forceOverwrite,
        animeAired,
      })
      if (Object.keys(patch).length > 0) {
        if (!dryRun) {
          await database
            .update(episode)
            .set(patch)
            .where(eq(episode.id, existing.id))
        }
        updatedEpisodes += 1
      }

      if (isRealImageUrl(meta.image)) {
        thumbnailsToInsert.push({
          episodeId: existing.id,
          mediaType: 'thumbnail',
          src: meta.image,
          source: 'anizip',
          priority: 50,
        })
      }
    } else if (createMissingEpisodes) {
      if (!dryRun) {
        const inserted = await database
          .insert(episode)
          .values({
            animeId: malId,
            number: meta.number,
            title: meta.title ?? `Episode ${meta.number}`,
            synopsis: meta.synopsis,
            aired: meta.aired,
            duration: meta.duration,
          })
          .onConflictDoNothing({
            target: [episode.animeId, episode.number],
          })
          .returning({ id: episode.id })

        const createdId = inserted[0]?.id
        if (createdId !== undefined) {
          insertedEpisodes += 1
          if (isRealImageUrl(meta.image)) {
            thumbnailsToInsert.push({
              episodeId: createdId,
              mediaType: 'thumbnail',
              src: meta.image,
              source: 'anizip',
              priority: 50,
            })
          }
        }
      } else {
        insertedEpisodes += 1
      }
    }
  }

  let insertedThumbnails = 0
  if (!dryRun && thumbnailsToInsert.length > 0) {
    for (let i = 0; i < thumbnailsToInsert.length; i += THUMBNAIL_BATCH_SIZE) {
      const batch = thumbnailsToInsert.slice(i, i + THUMBNAIL_BATCH_SIZE)
      const inserted = await database
        .insert(episodeMedia)
        .values(batch)
        .onConflictDoNothing({
          target: [
            episodeMedia.episodeId,
            episodeMedia.mediaType,
            episodeMedia.src,
          ],
        })
        .returning({ id: episodeMedia.id })
      insertedThumbnails += inserted.length
    }
  }

  return {
    ok: true,
    malId,
    totalParsed: parsedEpisodes.length,
    updatedEpisodes,
    insertedEpisodes,
    insertedThumbnails,
  }
}
