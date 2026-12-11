import type {
  KitsuCharactersPage,
  KitsuImages,
  KitsuMappedItem,
} from './types.js'

/**
 * Parsers puros de las respuestas JSON:API de Kitsu (`/api/edge`). Toda
 * entrada es `unknown`: Kitsu devuelve `null` en imágenes ausentes y strings
 * en lugar de números en algunos campos.
 */

type Obj = Record<string, unknown>

const asObj = (value: unknown): Obj | null =>
  value && typeof value === 'object' ? (value as Obj) : null

const asList = (value: unknown): Obj[] =>
  Array.isArray(value) ? value.filter((v): v is Obj => asObj(v) !== null) : []

const toInt = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

const pick = (image: unknown, ...sizes: string[]): string | undefined => {
  const record = asObj(image)
  if (!record) return undefined
  for (const size of sizes) {
    const url = record[size]
    if (typeof url === 'string' && url.startsWith('http')) return url
  }
  return undefined
}

/** Póster: el `original` (lo que se comprueba contra el placeholder). */
export const posterOf = (image: unknown) => pick(image, 'original')

/** Banner: `large` es la variante 3360x800 ya recortada. */
export const bannerOf = (image: unknown) => pick(image, 'large', 'original')

/** Foto de persona/personaje: la mayor disponible. */
export const photoOf = (image: unknown) => pick(image, 'original', 'large')

const imagesOf = (resource: Obj): KitsuImages | null => {
  const kitsuId = toInt(resource.id)
  if (kitsuId === null) return null
  const attributes = asObj(resource.attributes) ?? {}
  return {
    kitsuId,
    poster: posterOf(attributes.posterImage),
    cover: bannerOf(attributes.coverImage),
  }
}

/** `/anime?filter[id]=…&fields[anime]=posterImage,coverImage`. */
export const parseAnimeBatch = (json: unknown): KitsuImages[] =>
  asList(asObj(json)?.data).flatMap((r) => {
    const images = imagesOf(r)
    return images ? [images] : []
  })

/** Mapping `externalId` (MAL) → id del `item` incluido. */
const mappingTargets = (json: unknown, type: string) => {
  const root = asObj(json)
  const included = new Map<number, Obj>()
  for (const r of asList(root?.included)) {
    const id = toInt(r.id)
    if (id !== null && r.type === type) included.set(id, r)
  }
  const out: { malId: number; item: Obj; kitsuId: number }[] = []
  for (const mapping of asList(root?.data)) {
    const malId = toInt(asObj(mapping.attributes)?.externalId)
    const ref = asObj(asObj(asObj(mapping.relationships)?.item)?.data)
    const kitsuId = toInt(ref?.id)
    if (malId === null || kitsuId === null || ref?.type !== type) continue
    const item = included.get(kitsuId)
    if (item) out.push({ malId, item, kitsuId })
  }
  return out
}

/** `/mappings?filter[externalSite]=myanimelist/manga&include=item`. */
export const parseMangaMappings = (json: unknown): KitsuMappedItem[] =>
  mappingTargets(json, 'manga').map(({ malId, item, kitsuId }) => {
    const images = imagesOf(item)
    return { malId, kitsuId, poster: images?.poster, cover: images?.cover }
  })

/** `/mappings?filter[externalSite]=myanimelist/people&include=item`. */
export const parsePeopleMappings = (json: unknown): KitsuMappedItem[] =>
  mappingTargets(json, 'people').map(({ malId, item, kitsuId }) => ({
    malId,
    kitsuId,
    poster: photoOf(asObj(item.attributes)?.image),
  }))

/** `/anime/{id}/characters?include=character` (una página). */
export const parseCharactersPage = (json: unknown): KitsuCharactersPage => {
  const root = asObj(json)
  const characters = asList(root?.included).flatMap((r) => {
    if (r.type !== 'characters') return []
    const attributes = asObj(r.attributes) ?? {}
    const kitsuId = toInt(r.id)
    const malId = toInt(attributes.malId)
    const image = photoOf(attributes.image)
    return kitsuId !== null && malId !== null && image
      ? [{ kitsuId, malId, image }]
      : []
  })
  const next = asObj(root?.links)?.next
  return { characters, next: typeof next === 'string' ? next : null }
}
