import { eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { miruroTitle } from '../../schemas/miruro.js'
import { extractMiruroCards } from '../miruro/miruro-cards.js'
import { extractMiruroInlinePayloads } from '../miruro/miruro-extract.js'
import {
  type MiruroFetchText,
  fetchMiruroHtml,
} from '../miruro/miruro-fetch.js'
import { parseAnimeInfo } from '../miruro/miruro-info.js'
import {
  DEFAULT_SOURCE_PRIORITY,
  MIRURO_AUDIO_LANGUAGE,
  resolveEffectivePriority,
  selectBestSourcesPerProviderAudio,
} from '../miruro/miruro-promote.js'
import { buildMiruroTitle } from '../miruro/miruro-title.js'
import type {
  MiruroEpisodeRow,
  MiruroTitleInfo,
  MiruroTitleInsert,
} from '../miruro/miruro-types.js'
import {
  buildMiruroEpisodeRows,
  parseMiruroWatch,
} from '../miruro/miruro-watch.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
  VideoStreamFormat,
} from './types.js'

const DEFAULT_MIRURO_ORIGIN = 'https://miruro.tv'
const MAX_INFO_CANDIDATES = 3
const MAX_SEARCH_QUERIES = 3

const isPositiveId = (id: number | null | undefined): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id > 0

const hasLatinCharacters = (value: string): boolean =>
  /\p{Script=Latin}/u.test(value)

const buildSearchQueries = (
  title?: string,
  synonyms?: readonly string[]
): string[] => {
  const queries: string[] = []
  const seen = new Set<string>()

  const addQuery = (raw: string | undefined, requireLatin: boolean): void => {
    if (queries.length >= MAX_SEARCH_QUERIES) return
    const trimmed = raw?.trim()
    if (!trimmed) return
    if (requireLatin && !hasLatinCharacters(trimmed)) return
    const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ')
    if (seen.has(normalized)) return
    seen.add(normalized)
    queries.push(trimmed)
  }

  addQuery(title, false)
  for (const synonym of synonyms ?? []) {
    addQuery(synonym, true)
  }

  return queries
}

export interface MiruroResolvedTitle {
  readonly token: string
  readonly slug: string
}

export interface MiruroProviderOptions {
  readonly miruroOrigin?: string
  readonly fetchText?: MiruroFetchText
  readonly db?: NodePgDatabase | null
}

interface CardExternalIds {
  readonly anilistIds: readonly number[]
  readonly malIds: readonly number[]
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const parsePositiveIntList = (value: unknown): number[] => {
  const items = Array.isArray(value) ? value : [value]
  const out: number[] = []
  for (const item of items) {
    if (typeof item === 'number' && Number.isInteger(item) && item > 0) {
      out.push(item)
    } else if (typeof item === 'string' && item.trim() !== '') {
      const parsed = Number(item.trim())
      if (Number.isInteger(parsed) && parsed > 0) {
        out.push(parsed)
      }
    }
  }
  return out
}

const isUndefinedTableError = (error: unknown): boolean => {
  const rec = asRecord(error)
  if (rec === null) return false
  if (rec.code === '42P01') return true
  const cause = asRecord(rec.cause)
  return cause !== null && cause.code === '42P01'
}

const extractCardExternalIds = (html: string): Map<string, CardExternalIds> => {
  const byToken = new Map<string, CardExternalIds>()
  let payloads: readonly unknown[]
  try {
    payloads = extractMiruroInlinePayloads(html)
  } catch {
    return byToken
  }

  const stack: unknown[] = [...payloads]
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === undefined) continue
    const record = asRecord(current)
    if (record !== null) {
      const anime = asRecord(record.anime) ?? record
      const token =
        typeof anime.id === 'string' && anime.id !== '' ? anime.id : null
      if (token !== null && !byToken.has(token)) {
        const ext =
          asRecord(anime.external_ids) ?? asRecord(anime.externalIds) ?? null
        const anilistIds = [
          ...parsePositiveIntList(ext?.anilist),
          ...parsePositiveIntList(anime.anilistId),
          ...parsePositiveIntList(anime.anilist_id),
        ]
        const malIds = [
          ...parsePositiveIntList(ext?.mal),
          ...parsePositiveIntList(anime.malId),
          ...parsePositiveIntList(anime.mal_id),
        ]
        if (anilistIds.length > 0 || malIds.length > 0) {
          byToken.set(token, { anilistIds, malIds })
        }
      }
      for (const child of Object.values(record)) stack.push(child)
    } else if (Array.isArray(current)) {
      for (const child of current) stack.push(child)
    }
  }
  return byToken
}

const matchesLookupIds = (
  anilistIds: readonly number[],
  malIds: readonly number[],
  lookup: Pick<VideoProviderLookup, 'anilistId' | 'malId'>
): boolean => {
  if (isPositiveId(lookup.anilistId) && anilistIds.includes(lookup.anilistId)) {
    return true
  }
  if (isPositiveId(lookup.malId) && malIds.includes(lookup.malId)) {
    return true
  }
  return false
}

const extractOriginHost = (origin: string): string => {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

export class MiruroProvider implements VideoSourceProvider {
  readonly id = 'miruro' as const

  private readonly miruroOrigin: string
  private readonly fetchText: MiruroFetchText
  private readonly db: NodePgDatabase | null
  private readonly titleCache = new Map<string, MiruroResolvedTitle>()

  constructor(options: MiruroProviderOptions = {}) {
    this.miruroOrigin = (options.miruroOrigin ?? DEFAULT_MIRURO_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchText = options.fetchText ?? fetchMiruroHtml
    this.db = options.db ?? null
  }

  private async lookupTitleInDb(
    anilistId: number | null | undefined,
    malId: number | null | undefined
  ): Promise<MiruroResolvedTitle | null> {
    if (this.db === null) return null
    const whereClause = isPositiveId(anilistId)
      ? eq(miruroTitle.anilistId, anilistId)
      : isPositiveId(malId)
        ? eq(miruroTitle.malId, malId)
        : null
    if (whereClause === null) return null

    try {
      const rows = await this.db
        .select({ token: miruroTitle.token, slug: miruroTitle.slug })
        .from(miruroTitle)
        .where(whereClause)
        .limit(1)
      const first = rows[0]
      if (first === undefined) return null
      return { token: first.token, slug: first.slug }
    } catch (error) {
      if (isUndefinedTableError(error)) return null
      throw error
    }
  }

  private async persistTitleBestEffort(row: MiruroTitleInsert): Promise<void> {
    if (this.db === null) return
    try {
      await this.db
        .insert(miruroTitle)
        .values(row)
        .onConflictDoUpdate({
          target: miruroTitle.token,
          set: {
            slug: row.slug,
            // Search-resolved rows carry 0 counts: never lower counts a seed stored.
            subCount: sql`GREATEST(${miruroTitle.subCount}, ${row.subCount})`,
            dubCount: sql`GREATEST(${miruroTitle.dubCount}, ${row.dubCount})`,
            domain: row.domain,
            fetchedAt: row.fetchedAt ?? new Date(),
          },
        })
    } catch (error) {
      if (isUndefinedTableError(error)) return
      // Best-effort staging cache; ignore non-fatal persistence errors.
    }
  }

  private getCachedTitle(
    anilistId: number | null | undefined,
    malId: number | null | undefined
  ): MiruroResolvedTitle | undefined {
    if (isPositiveId(anilistId)) {
      const cached = this.titleCache.get(`anilist:${anilistId}`)
      if (cached !== undefined) return cached
    }
    if (isPositiveId(malId)) {
      const cached = this.titleCache.get(`mal:${malId}`)
      if (cached !== undefined) return cached
    }
    return undefined
  }

  private cacheTitle(
    resolved: MiruroResolvedTitle,
    anilistId: number | null | undefined,
    malId: number | null | undefined
  ): void {
    if (isPositiveId(anilistId)) {
      this.titleCache.set(`anilist:${anilistId}`, resolved)
    }
    if (isPositiveId(malId)) {
      this.titleCache.set(`mal:${malId}`, resolved)
    }
  }

  async resolveTitle(
    lookup: Pick<
      VideoProviderLookup,
      'anilistId' | 'malId' | 'title' | 'synonyms'
    >
  ): Promise<MiruroResolvedTitle | null> {
    if (!isPositiveId(lookup.anilistId) && !isPositiveId(lookup.malId)) {
      return null
    }

    const cached = this.getCachedTitle(lookup.anilistId, lookup.malId)
    if (cached !== undefined) return cached

    const fromDb = await this.lookupTitleInDb(lookup.anilistId, lookup.malId)
    if (fromDb !== null) {
      this.cacheTitle(fromDb, lookup.anilistId, lookup.malId)
      return fromDb
    }

    const searchQueries = buildSearchQueries(lookup.title, lookup.synonyms)
    if (searchQueries.length === 0) return null

    const domain = extractOriginHost(this.miruroOrigin)
    const checkedInfoTokens = new Set<string>()

    for (const queryTitle of searchQueries) {
      const searchUrl = `${this.miruroOrigin}/search?q=${encodeURIComponent(queryTitle)}`
      let searchHtml: string
      try {
        searchHtml = await this.fetchText(searchUrl)
      } catch {
        continue
      }

      let cards: ReturnType<typeof extractMiruroCards>
      try {
        cards = extractMiruroCards(searchHtml)
      } catch {
        continue
      }

      const cardExternalIds = extractCardExternalIds(searchHtml)

      // Pass 1: direct match from search card external IDs
      for (const card of cards) {
        if (card.slug === null || card.token === '') continue
        const ext = cardExternalIds.get(card.token)
        if (ext === undefined) continue
        if (matchesLookupIds(ext.anilistIds, ext.malIds, lookup)) {
          const resolved: MiruroResolvedTitle = {
            token: card.token,
            slug: card.slug,
          }
          const resolvedAnilistId =
            ext.anilistIds[0] ??
            (isPositiveId(lookup.anilistId) ? lookup.anilistId : null)
          const resolvedMalId =
            ext.malIds[0] ?? (isPositiveId(lookup.malId) ? lookup.malId : null)
          this.cacheTitle(resolved, resolvedAnilistId, resolvedMalId)
          if (isPositiveId(resolvedAnilistId)) {
            await this.persistTitleBestEffort({
              token: card.token,
              slug: card.slug,
              anilistId: resolvedAnilistId,
              malId: resolvedMalId,
              subCount: 0,
              dubCount: 0,
              domain,
              fetchedAt: new Date(),
            })
          }
          return resolved
        }
      }

      // Pass 2: verify up to 3 top candidates via /info/<token>/<slug>
      const candidates = cards
        .filter(
          (
            card
          ): card is {
            token: string
            slug: string
            titleRomaji: string | null
          } =>
            card.slug !== null &&
            card.token !== '' &&
            !checkedInfoTokens.has(card.token)
        )
        .slice(0, MAX_INFO_CANDIDATES)

      for (const candidate of candidates) {
        checkedInfoTokens.add(candidate.token)
        const infoUrl = `${this.miruroOrigin}/info/${candidate.token}/${candidate.slug}`
        let info: MiruroTitleInfo
        try {
          const infoHtml = await this.fetchText(infoUrl)
          info = parseAnimeInfo(infoHtml, candidate.token)
        } catch {
          continue
        }

        const anilistIds = parsePositiveIntList(info.externalIds.anilist)
        const malIds = parsePositiveIntList(info.externalIds.mal)
        if (!matchesLookupIds(anilistIds, malIds, lookup)) {
          continue
        }

        const resolved: MiruroResolvedTitle = {
          token: info.token,
          slug: info.slug,
        }
        const resolvedAnilistId =
          anilistIds[0] ??
          (isPositiveId(lookup.anilistId) ? lookup.anilistId : null)
        const resolvedMalId =
          malIds[0] ?? (isPositiveId(lookup.malId) ? lookup.malId : null)
        this.cacheTitle(resolved, resolvedAnilistId, resolvedMalId)

        if (isPositiveId(resolvedAnilistId)) {
          try {
            const titleRow = buildMiruroTitle(info, domain)
            await this.persistTitleBestEffort(titleRow)
          } catch {
            // Ignore if info lacked a strict anilistId when matched via malId.
          }
        }
        return resolved
      }
    }

    return null
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    const resolvedTitle = await this.resolveTitle(lookup)
    if (resolvedTitle === null) {
      return { sources: [], subtitles: [] }
    }

    const audios: readonly VideoAudioTrack[] = lookup.preferredAudio ?? [
      'sub',
      'dub',
    ]
    const now = new Date()
    const stagedRows: MiruroEpisodeRow[] = []
    const subtitles: NormalizedSubtitleTrack[] = []
    const seenSubKeys = new Set<string>()
    let syntheticId = 1

    // Sub and dub watch pages are independent: fetch them together and keep
    // per-audio failure isolation (a failed audio contributes nothing).
    const settled = await Promise.allSettled(
      audios.map(async (audio) => {
        const watchUrl = `${this.miruroOrigin}/watch/${resolvedTitle.token}/${resolvedTitle.slug}?ep=${lookup.episodeNumber}&audio=${audio}`
        const html = await this.fetchText(watchUrl)
        const watch = parseMiruroWatch(html, audio)
        // Miruro answers an episode it does not have yet with another one
        // (usually the latest). Persisting that under the requested episode
        // would play the previous episode's video, so it is dropped.
        if (watch.episodeNumber !== lookup.episodeNumber) {
          return { rows: [], subs: [] }
        }
        return buildMiruroEpisodeRows(watch, resolvedTitle.token, now)
      })
    )

    for (const entry of settled) {
      if (entry.status !== 'fulfilled') continue
      const { rows, subs } = entry.value

      for (const row of rows) {
        stagedRows.push({
          id: syntheticId++,
          token: row.token,
          episodeNumber: row.episodeNumber,
          audio: row.audio,
          provider: row.provider,
          serverName: row.serverName ?? null,
          format: row.format,
          quality: row.quality ?? null,
          headers: row.headers ?? null,
          sealedSrc: row.sealedSrc,
          ...(row.thumbnails !== undefined
            ? { thumbnails: row.thumbnails }
            : {}),
          priority: row.priority ?? DEFAULT_SOURCE_PRIORITY,
          fetchedAt: row.fetchedAt ?? now,
        })
      }

      for (const sub of subs) {
        const subKey = `${sub.provider}\0${sub.language}\0${sub.src}`
        if (seenSubKeys.has(subKey)) continue
        seenSubKeys.add(subKey)
        subtitles.push({
          provider: sub.provider,
          language: sub.language,
          ...(sub.label !== null ? { label: sub.label } : {}),
          src: sub.src,
        })
      }
    }

    const winningRows = selectBestSourcesPerProviderAudio(stagedRows)
    const sources: NormalizedVideoSource[] = winningRows.map((row) => ({
      provider: row.provider,
      serverName: row.serverName,
      audio: row.audio as VideoAudioTrack,
      format: row.format as VideoStreamFormat,
      quality: row.quality,
      src: row.sealedSrc,
      headers: row.headers,
      priority: resolveEffectivePriority(row.provider, row.priority),
      audioLanguage: MIRURO_AUDIO_LANGUAGE[row.audio as VideoAudioTrack],
      hardsubLanguage: null,
      ...(row.thumbnails !== undefined ? { thumbnails: row.thumbnails } : {}),
    }))

    return { sources, subtitles }
  }
}
