import { asArray, asPositiveInt, asRecord, asText } from './json.js'
import type { GetJson, MetadataIds, PublicationFacts } from './types.js'

export const MANGABAKA_BASE = 'https://api.mangabaka.org/v1'

/** MangaUpdates ids are base-36 in MangaBaka/URLs (`ylx5wzn`). */
export const mangaUpdatesIdFromSlug = (slug: unknown): number | undefined => {
  if (typeof slug === 'number') return asPositiveInt(slug)
  const text = asText(slug)?.toLowerCase()
  if (!text || !/^[0-9a-z]{1,12}$/.test(text)) return undefined
  const id = Number.parseInt(text, 36)
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}

export interface MangaBakaResult {
  readonly ids: MetadataIds
  readonly facts: PublicationFacts
}

/**
 * Parses `/v1/source/my-anime-list/{id}`: the crosswalk (MangaBaka,
 * MangaUpdates and, when listed, MangaDex ids) plus final counts, licensing
 * and publishers.
 */
export const parseMangaBaka = (body: unknown): MangaBakaResult | undefined => {
  const data = asRecord(asRecord(body)?.data)
  const series = asArray(data?.series)
    .map(asRecord)
    .find((entry) => entry !== null && entry.state !== 'deleted')
  if (!series) return undefined
  const source = asRecord(series.source) ?? {}
  const mangaupdatesId = mangaUpdatesIdFromSlug(
    asRecord(source.manga_updates)?.id
  )
  const mangadexId = asText(asRecord(source.mangadex)?.id)
  const mangabakaId = asPositiveInt(series.id)
  const publishers = asArray(series.publishers).flatMap((raw) => {
    const entry = asRecord(raw)
    const name = asText(entry?.name)
    const type = asText(entry?.type) ?? 'Other'
    return name ? [{ name, type }] : []
  })
  const licensed = series.is_licensed
  const finalVolume = asPositiveInt(series.final_volume)
  const totalChapters = asPositiveInt(series.total_chapters)
  return {
    ids: {
      ...(mangabakaId ? { mangabakaId } : {}),
      ...(mangaupdatesId ? { mangaupdatesId } : {}),
      ...(mangadexId ? { mangadexId } : {}),
    },
    facts: {
      ...(finalVolume ? { finalVolume } : {}),
      ...(totalChapters ? { totalChapters } : {}),
      ...(typeof licensed === 'boolean' ? { licensed } : {}),
      publishers,
      magazines: [],
    },
  }
}

export const fetchMangaBaka = async (
  getJson: GetJson,
  malId: number
): Promise<MangaBakaResult | undefined> =>
  parseMangaBaka(
    await getJson(`${MANGABAKA_BASE}/source/my-anime-list/${malId}`)
  )
