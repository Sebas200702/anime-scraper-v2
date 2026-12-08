import { eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { miruroTitle } from '../../schemas/miruro.js'
import { extractMiruroCards } from '../miruro/miruro-cards.js'
import { extractMiruroInlinePayloads } from '../miruro/miruro-extract.js'
import { parseAnimeInfo } from '../miruro/miruro-info.js'
import {
  DEFAULT_SOURCE_PRIORITY,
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

export interface MiruroResolvedTitle {
  readonly token: string
  readonly slug: string
}

export interface MiruroProviderOptions {
  readonly sidecarUrl: string
  readonly miruroOrigin?: string
  readonly fetchImpl?: typeof fetch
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
  if (lookup.anilistId > 0 && anilistIds.includes(lookup.anilistId)) {
    return true
  }
  if (
    lookup.malId !== undefined &&
    lookup.malId !== null &&
    lookup.malId > 0 &&
    malIds.includes(lookup.malId)
  ) {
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

  private readonly sidecarUrl: string
  private readonly miruroOrigin: string
  private readonly fetchImpl: typeof fetch
  private readonly db: NodePgDatabase | null
  private readonly titleCache = new Map<number, MiruroResolvedTitle>()

  constructor(options: MiruroProviderOptions) {
    this.sidecarUrl = options.sidecarUrl.replace(/\/+$/, '')
    this.miruroOrigin = (options.miruroOrigin ?? DEFAULT_MIRURO_ORIGIN).replace(
      /\/+$/,
      ''
    )
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
    this.db = options.db ?? null
  }

  private async fetchViaSidecar(url: string): Promise<string> {
    const response = await this.fetchImpl(`${this.sidecarUrl}/fetch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    })
    if (!response.ok) {
      throw new Error(
        `Sidecar fetch failed with status ${response.status} for ${url}`
      )
    }
    const payload = asRecord(await response.json())
    const html = payload?.html ?? payload?.body ?? payload?.text
    if (typeof html !== 'string') {
      throw new Error(`Sidecar payload missing html/body/text for ${url}`)
    }
    return html
  }

  private async lookupTitleInDb(
    anilistId: number
  ): Promise<MiruroResolvedTitle | null> {
    if (this.db === null || anilistId <= 0) return null
    try {
      const rows = await this.db
        .select({ token: miruroTitle.token, slug: miruroTitle.slug })
        .from(miruroTitle)
        .where(eq(miruroTitle.anilistId, anilistId))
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
            subCount: row.subCount,
            dubCount: row.dubCount,
            domain: row.domain,
            fetchedAt: row.fetchedAt ?? new Date(),
          },
        })
    } catch (error) {
      if (isUndefinedTableError(error)) return
      // Best-effort staging cache; ignore non-fatal persistence errors.
    }
  }

  private cacheTitle(anilistId: number, resolved: MiruroResolvedTitle): void {
    if (anilistId > 0) {
      this.titleCache.set(anilistId, resolved)
    }
  }

  async resolveTitle(
    lookup: Pick<VideoProviderLookup, 'anilistId' | 'malId' | 'title'>
  ): Promise<MiruroResolvedTitle | null> {
    if (lookup.anilistId > 0) {
      const cached = this.titleCache.get(lookup.anilistId)
      if (cached !== undefined) return cached

      const fromDb = await this.lookupTitleInDb(lookup.anilistId)
      if (fromDb !== null) {
        this.cacheTitle(lookup.anilistId, fromDb)
        return fromDb
      }
    }

    const queryTitle = lookup.title?.trim()
    if (!queryTitle) return null

    const searchUrl = `${this.miruroOrigin}/search?q=${encodeURIComponent(queryTitle)}`
    let searchHtml: string
    try {
      searchHtml = await this.fetchViaSidecar(searchUrl)
    } catch {
      return null
    }

    let cards: ReturnType<typeof extractMiruroCards>
    try {
      cards = extractMiruroCards(searchHtml)
    } catch {
      return null
    }

    const cardExternalIds = extractCardExternalIds(searchHtml)
    const domain = extractOriginHost(this.miruroOrigin)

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
        const resolvedAnilistId = ext.anilistIds[0] ?? lookup.anilistId
        this.cacheTitle(resolvedAnilistId, resolved)
        if (resolvedAnilistId > 0) {
          await this.persistTitleBestEffort({
            token: card.token,
            slug: card.slug,
            anilistId: resolvedAnilistId,
            malId: ext.malIds[0] ?? lookup.malId ?? null,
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
        } => card.slug !== null && card.token !== ''
      )
      .slice(0, MAX_INFO_CANDIDATES)

    for (const candidate of candidates) {
      const infoUrl = `${this.miruroOrigin}/info/${candidate.token}/${candidate.slug}`
      let info: MiruroTitleInfo
      try {
        const infoHtml = await this.fetchViaSidecar(infoUrl)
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
      const resolvedAnilistId = anilistIds[0] ?? lookup.anilistId
      this.cacheTitle(resolvedAnilistId, resolved)

      try {
        const titleRow = buildMiruroTitle(info, domain)
        await this.persistTitleBestEffort(titleRow)
      } catch {
        // Ignore if info lacked a strict anilistId when matched via malId.
      }
      return resolved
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

    for (const audio of audios) {
      const watchUrl = `${this.miruroOrigin}/watch/${resolvedTitle.token}/${resolvedTitle.slug}?ep=${lookup.episodeNumber}&audio=${audio}`
      try {
        const html = await this.fetchViaSidecar(watchUrl)
        const watch = parseMiruroWatch(html, audio)
        const { rows, subs } = buildMiruroEpisodeRows(
          watch,
          resolvedTitle.token,
          now
        )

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
            src: sub.src,
          })
        }
      } catch {
        // Partial audio resilience: if one audio fails, continue with others.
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
    }))

    return { sources, subtitles }
  }
}
