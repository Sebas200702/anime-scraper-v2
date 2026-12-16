import { FetchError } from '../httpError.js'
import { fetchMangaBaka } from './mangabaka.js'
import { fetchCovers } from './mangadex-covers.js'
import {
  type MangaDexSeries,
  fetchMangaDexSeries,
  findMangaDexSeries,
} from './mangadex-search.js'
import { fetchMangaDexChapters } from './mangadex.js'
import { fetchReleases, fetchSeries } from './mangaupdates.js'
import { notFoundAsUndefined } from './transport.js'
import type {
  ChapterFact,
  GatheredMetadata,
  GetJson,
  MetadataIds,
  MetadataSource,
  PublicationFacts,
  VolumeFact,
} from './types.js'
import { findYearLabels } from './year-label.js'

/** What the DB already knows about the work. */
export interface MangaMetadataContext {
  readonly mangaId: number
  readonly titles: readonly string[]
  readonly ids: MetadataIds
}

type Logger = (event: string, detail: Record<string, unknown>) => void

/**
 * Failures that a later attempt can fix: retry the task, never save a hole.
 * `blocked` (403) is per proxy on these APIs (the same request succeeds from
 * another IP), so the retry, on another proxy, fixes it too.
 */
const TRANSIENT = new Set([
  'rate_limit',
  'timeout',
  'network',
  'transient',
  'blocked',
])
export const isTransient = (error: unknown): boolean =>
  error instanceof FetchError && TRANSIENT.has(error.kind)

/**
 * Runs one source; a failure only drops that source. The first failure is
 * kept so the caller can retry the task when nothing at all was gathered.
 */
const settle = async <T>(
  source: MetadataSource,
  run: () => Promise<T>,
  failures: unknown[],
  log: Logger
): Promise<T | undefined> => {
  try {
    return await notFoundAsUndefined(run)
  } catch (error) {
    failures.push(error)
    log('source_failed', { source, error: String(error) })
    return undefined
  }
}

/** The MangaDex series: stored id (re-read only when its links are needed), else a search. */
const lookupMangaDex = (
  context: MangaMetadataContext,
  getJson: GetJson
): Promise<MangaDexSeries | undefined> => {
  const { mangadexId, mangaupdatesId } = context.ids
  if (mangadexId && mangaupdatesId) return Promise.resolve({ id: mangadexId })
  if (mangadexId) return fetchMangaDexSeries(getJson, mangadexId)
  return findMangaDexSeries(getJson, context.mangaId, context.titles)
}

/**
 * Gathers the metadata of one manga. MangaDex is looked up first: its
 * `links.mu` gives the MangaUpdates id. MangaBaka (bandwidth-capped) is only
 * asked when that id is still unknown. Then MangaUpdates (series + dated
 * releases) and MangaDex (chapters + covers) run in parallel.
 * Ids already stored win over lookups.
 *
 * @throws The first source error when nothing at all was gathered and some
 * source failed (the task retries); an unknown work just yields nothing.
 */
export const gatherMangaMetadata = async (
  context: MangaMetadataContext,
  getJson: GetJson,
  log: Logger = () => undefined
): Promise<GatheredMetadata> => {
  const failures: unknown[] = []
  const publication: { source: MetadataSource; facts: PublicationFacts }[] = []
  const series = await settle(
    'mangadex',
    () => lookupMangaDex(context, getJson),
    failures,
    log
  )
  let mangadexId = context.ids.mangadexId ?? series?.id
  let mangaupdatesId = context.ids.mangaupdatesId ?? series?.mangaupdatesId
  let mangabakaIds: MetadataIds = {}
  if (!mangaupdatesId) {
    const baka = await settle(
      'mangabaka',
      () => fetchMangaBaka(getJson, context.mangaId),
      failures,
      log
    )
    if (baka) publication.push({ source: 'mangabaka', facts: baka.facts })
    mangabakaIds = baka?.ids ?? {}
    mangaupdatesId = baka?.ids.mangaupdatesId
    mangadexId ??= baka?.ids.mangadexId
  }

  let foreignReleases = false
  const muId = mangaupdatesId
  const mangaupdates = async (): Promise<ChapterFact[]> => {
    if (!muId) return []
    const found = await fetchSeries(getJson, muId)
    if (!found) return []
    publication.push({ source: 'mangaupdates', facts: found.facts })
    const releases = await fetchReleases(
      getJson,
      found.id ?? muId,
      found.officialGroups
    )
    foreignReleases = releases.foreign
    return releases.facts
  }

  let volumes: VolumeFact[] = []
  let externalOnly: string[] = []
  const mdId = mangadexId
  const mangadex = async (): Promise<ChapterFact[]> => {
    if (!mdId) return []
    const [found, covers] = await Promise.all([
      fetchMangaDexChapters(getJson, mdId),
      fetchCovers(getJson, mdId),
    ])
    volumes = covers
    externalOnly = found.externalOnly
    return found.facts
  }

  const [muFacts, mdFacts] = await Promise.all([
    settle('mangaupdates', mangaupdates, failures, log),
    settle('mangadex', mangadex, failures, log),
  ])
  const gathered = [...(muFacts ?? []), ...(mdFacts ?? [])]
  const years = new Set(findYearLabels(gathered))
  const chapters = gathered.filter((fact) => !years.has(fact.number))
  const empty = chapters.length === 0 && publication.length === 0
  if (empty && failures.length > 0) throw failures[0]
  // A rate-limited MangaUpdates/MangaDex would save the work without its
  // dates; retry the task instead (MangaBaka is only a crosswalk fallback).
  const transient = failures.find(
    (error) =>
      isTransient(error) &&
      !(error instanceof FetchError && error.url.includes('mangabaka'))
  )
  if (transient) throw transient

  const ids: MetadataIds = {
    ...context.ids,
    ...mangabakaIds,
    ...(muId ? { mangaupdatesId: muId } : {}),
    ...(mdId ? { mangadexId: mdId } : {}),
  }
  const kept = new Set(chapters.map((fact) => fact.number))
  const numbers = [...externalOnly, ...years].filter((n) => !kept.has(n))
  return {
    mangaId: context.mangaId,
    ids,
    chapters,
    volumes,
    publication,
    ...(numbers.length > 0 || foreignReleases
      ? { purge: { numbers, foreignReleases } }
      : {}),
  }
}
