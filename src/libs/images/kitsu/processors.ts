import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import type { NewMedia } from '../../../types/index.js'
import type { KitsuClient } from './client.js'
import {
  parseAnimeBatch,
  parseCharactersPage,
  parseMangaMappings,
  parsePeopleMappings,
} from './parse.js'
import { checkPoster } from './placeholder.js'
import type { KitsuSink } from './sink.js'
import { SOURCE } from './sink.js'
import type { KitsuStats } from './types.js'

export const BATCH_SIZE = 20
/** Páginas de reparto por anime (20 personajes cada una). */
export const DEFAULT_MAX_CHARACTER_PAGES = 6

export interface Ctx {
  client: KitsuClient
  sink: KitsuSink
  stats: KitsuStats
}

const ids = (list: number[]) => list.join(',')

/**
 * Póster utilizable: regla de URL (S1) y, para Kitsu, bytes (HEAD + hash). Un
 * placeholder o una comprobación imposible nunca se guarda.
 */
const acceptPoster = async (url: string, ctx: Ctx): Promise<boolean> => {
  if (isProviderPlaceholderUrl(url)) {
    ctx.stats.placeholderByUrl++
    return false
  }
  const verdict = await checkPoster(url, ctx.client.probe())
  if (verdict === 'placeholder') ctx.stats.placeholderByHash++
  if (verdict === 'unverified') ctx.stats.unverified++
  if (verdict !== 'real') return false
  ctx.stats.found++
  return true
}

/** Banner/foto sin comprobación de bytes: solo la regla de URL. */
const acceptUrl = (url: string, ctx: Ctx): boolean => {
  if (isProviderPlaceholderUrl(url)) {
    ctx.stats.placeholderByUrl++
    return false
  }
  ctx.stats.found++
  return true
}

const media = (
  entityType: NewMedia['entityType'],
  entityId: number,
  mediaType: string,
  src: string,
  size: string
): NewMedia => ({ entityType, entityId, mediaType, src, size, source: SOURCE })

/** Anime (`anime_id` → `kitsu_id`): `posterImage` y `coverImage`. */
export const processAnimeBatch = async (
  batch: { anime_id: number; kitsu_id: number }[],
  ctx: Ctx
) => {
  const json = await ctx.client.getJson(
    'anime',
    `/anime?filter[id]=${ids(batch.map((b) => b.kitsu_id))}&fields[anime]=posterImage,coverImage&page[limit]=${BATCH_SIZE}`
  )
  if (!json) return
  const byKitsu = new Map(parseAnimeBatch(json).map((i) => [i.kitsuId, i]))
  const items: NewMedia[] = []
  for (const { anime_id, kitsu_id } of batch) {
    const images = byKitsu.get(kitsu_id)
    if (!images) continue
    if (images.poster && (await acceptPoster(images.poster, ctx)))
      items.push(media('anime', anime_id, 'poster', images.poster, 'original'))
    if (images.cover && acceptUrl(images.cover, ctx))
      items.push(media('anime', anime_id, 'banner', images.cover, 'large'))
  }
  ctx.stats.inserted += await ctx.sink.saveMedia(items)
}

/** Manga por mapping MAL: `posterImage` → cover, `coverImage` → banner. */
export const processMangaBatch = async (malIds: number[], ctx: Ctx) => {
  const json = await ctx.client.getJson(
    'manga',
    `/mappings?filter[externalSite]=myanimelist/manga&filter[externalId]=${ids(malIds)}&include=item&fields[manga]=posterImage,coverImage&page[limit]=${BATCH_SIZE}`
  )
  if (!json) return
  const rows: Parameters<KitsuSink['saveMangaMedia']>[0] = []
  const pairs: { mangaId: number; kitsuId: number }[] = []
  for (const item of parseMangaMappings(json)) {
    if (!malIds.includes(item.malId)) continue
    pairs.push({ mangaId: item.malId, kitsuId: item.kitsuId })
    if (item.poster && (await acceptPoster(item.poster, ctx)))
      rows.push({
        mangaId: item.malId,
        mediaType: 'cover',
        src: item.poster,
        size: 'original',
      })
    if (item.cover && acceptUrl(item.cover, ctx))
      rows.push({
        mangaId: item.malId,
        mediaType: 'banner',
        src: item.cover,
        size: 'large',
      })
  }
  ctx.stats.mappedIdsFilled += await ctx.sink.fillMangaKitsuIds(pairs)
  ctx.stats.inserted += await ctx.sink.saveMangaMedia(rows)
}

/** Personas por mapping MAL: `image` → `staff_media`. */
export const processPeopleBatch = async (malIds: number[], ctx: Ctx) => {
  const json = await ctx.client.getJson(
    'people',
    `/mappings?filter[externalSite]=myanimelist/people&filter[externalId]=${ids(malIds)}&include=item&fields[people]=image&page[limit]=${BATCH_SIZE}`
  )
  if (!json) return
  const items: NewMedia[] = []
  for (const item of parsePeopleMappings(json)) {
    if (!malIds.includes(item.malId) || !item.poster) continue
    if (acceptUrl(item.poster, ctx))
      items.push(media('staff', item.malId, 'poster', item.poster, 'original'))
  }
  ctx.stats.inserted += await ctx.sink.saveMedia(items)
}

/** Personajes de un anime (alternativas): `malId` → `character_media`. */
export const processAnimeCharacters = async (
  kitsuAnimeId: number,
  ctx: Ctx,
  maxPages = DEFAULT_MAX_CHARACTER_PAGES
) => {
  const items: NewMedia[] = []
  const seen = new Set<number>()
  for (let page = 0; page < maxPages; page++) {
    const json = await ctx.client.getJson(
      'characters',
      `/anime/${kitsuAnimeId}/characters?include=character&fields[characters]=malId,image&page[limit]=${BATCH_SIZE}&page[offset]=${page * BATCH_SIZE}`
    )
    if (!json) break
    const { characters, next } = parseCharactersPage(json)
    const known = await ctx.sink.existingIds(
      'character',
      characters.map((c) => c.malId)
    )
    for (const c of characters) {
      if (!known.has(c.malId) || seen.has(c.malId)) continue
      seen.add(c.malId)
      if (acceptUrl(c.image, ctx))
        items.push(media('character', c.malId, 'poster', c.image, 'original'))
    }
    if (!next) break
  }
  ctx.stats.inserted += await ctx.sink.saveMedia(items)
}
