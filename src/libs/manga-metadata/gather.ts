import { fetchMangaBaka } from './mangabaka.js'
import { fetchCovers } from './mangadex-covers.js'
import { fetchAggregate, fetchFeed, findMangaDexId } from './mangadex.js'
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

/** What the DB already knows about the work. */
export interface MangaMetadataContext {
  readonly mangaId: number
  readonly titles: readonly string[]
  readonly ids: MetadataIds
}

type Logger = (event: string, detail: Record<string, unknown>) => void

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

/**
 * Gathers the metadata of one manga: MangaBaka crosswalk first (ids and
 * per-work facts), then MangaUpdates (series + dated releases) and MangaDex
 * (aggregate + en/ja feed) in parallel. Ids already stored win over lookups.
 *
 * @throws The first source error when every source failed (task retries).
 */
export const gatherMangaMetadata = async (
  context: MangaMetadataContext,
  getJson: GetJson,
  log: Logger = () => undefined
): Promise<GatheredMetadata> => {
  const failures: unknown[] = []
  const publication: { source: MetadataSource; facts: PublicationFacts }[] = []
  const baka = await settle(
    'mangabaka',
    () => fetchMangaBaka(getJson, context.mangaId),
    failures,
    log
  )
  if (baka) publication.push({ source: 'mangabaka', facts: baka.facts })

  const mangaupdatesId = context.ids.mangaupdatesId ?? baka?.ids.mangaupdatesId
  const mangaupdates = async (): Promise<ChapterFact[]> => {
    if (!mangaupdatesId) return []
    const series = await fetchSeries(getJson, mangaupdatesId)
    if (!series) return []
    publication.push({ source: 'mangaupdates', facts: series.facts })
    return fetchReleases(getJson, mangaupdatesId, series.officialGroups)
  }

  let mangadexId = context.ids.mangadexId ?? baka?.ids.mangadexId
  let volumes: VolumeFact[] = []
  const mangadex = async (): Promise<ChapterFact[]> => {
    mangadexId ??= await findMangaDexId(
      getJson,
      context.mangaId,
      context.titles
    )
    if (!mangadexId) return []
    const id = mangadexId
    const [aggregate, feed, covers] = await Promise.all([
      fetchAggregate(getJson, id),
      fetchFeed(getJson, id),
      fetchCovers(getJson, id),
    ])
    volumes = covers
    return [...aggregate, ...feed]
  }

  const [muFacts, mdFacts] = await Promise.all([
    settle('mangaupdates', mangaupdates, failures, log),
    settle('mangadex', mangadex, failures, log),
  ])
  const chapters = [...(muFacts ?? []), ...(mdFacts ?? [])]
  if (failures.length === 3) throw failures[0]

  const ids: MetadataIds = {
    ...context.ids,
    ...baka?.ids,
    ...(mangaupdatesId ? { mangaupdatesId } : {}),
    ...(mangadexId ? { mangadexId } : {}),
  }
  return { mangaId: context.mangaId, ids, chapters, volumes, publication }
}
