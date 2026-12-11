import type { NewMedia } from '../../../types/index.js'

export const WIKIDATA_SOURCE = 'wikidata'
/** Below AniList/Kitsu/MAL/TVDB (10-30): Commons photos are a last resort. */
export const WIKIDATA_PRIORITY = 50
export const SPARQL_ENDPOINT = 'https://query.wikidata.org/sparql'
export const MAX_VALUES_PER_QUERY = 500
export const COMMONS_WIDTH = 600

export type WikidataKind = 'staff' | 'anime' | 'producer'

interface KindSpec {
  /** Property holding the MyAnimeList id (verified by querying labels). */
  idProperty: string
  /** Image property: P18 (image) for people, P154 (logo image) for works/companies. */
  imageProperty: string
  entityType: 'staff' | 'anime' | 'producer'
  mediaType: string
}

export const KIND_SPECS: Record<WikidataKind, KindSpec> = {
  // P4084 = "MyAnimeList people ID"
  staff: {
    idProperty: 'P4084',
    imageProperty: 'P18',
    entityType: 'staff',
    mediaType: 'poster',
  },
  // P4086 = "MyAnimeList anime ID"
  anime: {
    idProperty: 'P4086',
    imageProperty: 'P154',
    entityType: 'anime',
    mediaType: 'clearlogo',
  },
  // P11490 = "MyAnimeList company ID" (the MAL producer id)
  producer: {
    idProperty: 'P11490',
    imageProperty: 'P154',
    entityType: 'producer',
    mediaType: 'logo',
  },
}

export const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size))
  return out
}

/** SPARQL for one chunk (≤ MAX_VALUES_PER_QUERY ids) of one kind. */
export const buildQuery = (kind: WikidataKind, ids: number[]): string => {
  if (ids.length === 0 || ids.length > MAX_VALUES_PER_QUERY) {
    throw new RangeError(`VALUES chunk must hold 1-${MAX_VALUES_PER_QUERY} ids`)
  }
  const { idProperty, imageProperty } = KIND_SPECS[kind]
  const values = ids.map((id) => `"${Math.trunc(id)}"`).join(' ')
  if (kind === 'staff') {
    // Staff rows are kept even without a photo: they carry the extra ids
    // (P11227 AniList staff id, P4985 TMDB person id) for the report.
    return `SELECT ?item ?id ?img ?anilist ?tmdb WHERE {
  VALUES ?id { ${values} }
  ?item wdt:${idProperty} ?id .
  OPTIONAL { ?item wdt:${imageProperty} ?img }
  OPTIONAL { ?item wdt:P11227 ?anilist }
  OPTIONAL { ?item wdt:P4985 ?tmdb }
}`
  }
  return `SELECT ?item ?id ?img WHERE {
  VALUES ?id { ${values} }
  ?item wdt:${idProperty} ?id ;
        wdt:${imageProperty} ?img .
}`
}

interface Binding {
  type?: string
  value?: string
}

export interface SparqlJson {
  results?: { bindings?: Record<string, Binding | undefined>[] }
}

const SAFE_EXTENSION = /\.(jpe?g|png|gif|svg|webp)$/i

/**
 * Wikidata serves image claims as `http://commons.wikimedia.org/wiki/Special:
 * FilePath/<name>`. Anything else is rejected; the result is the https URL
 * scaled to 600 px (Commons renders SVG logos to PNG at that width).
 */
export const toCommonsUrl = (uri: string | undefined): string | undefined => {
  if (!uri) return undefined
  let parsed: URL
  try {
    parsed = new URL(uri)
  } catch {
    return undefined
  }
  if (parsed.hostname !== 'commons.wikimedia.org') return undefined
  const prefix = '/wiki/Special:FilePath/'
  if (!parsed.pathname.startsWith(prefix)) return undefined
  const name = parsed.pathname.slice(prefix.length)
  if (!name || !SAFE_EXTENSION.test(name)) return undefined
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${name}?width=${COMMONS_WIDTH}`
}

export interface WikidataEntry {
  malId: number
  qid: string
  images: string[]
  anilistIds: number[]
  tmdbIds: number[]
}

const toPositiveInt = (value: string | undefined): number | undefined => {
  if (!value || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

/**
 * Collapses the (OPTIONAL cross-product) rows into one entry per requested MAL
 * id. Ids outside `requested` are ignored: the answer must equal what we asked.
 */
export const parseBindings = (
  json: SparqlJson,
  requested: ReadonlySet<number>
): Map<number, WikidataEntry> => {
  const out = new Map<number, WikidataEntry>()
  for (const row of json.results?.bindings ?? []) {
    const malId = toPositiveInt(row.id?.value)
    if (malId === undefined || !requested.has(malId)) continue
    const qid = row.item?.value?.split('/').pop() ?? ''
    const entry = out.get(malId) ?? {
      malId,
      qid,
      images: [],
      anilistIds: [],
      tmdbIds: [],
    }
    const image = toCommonsUrl(row.img?.value)
    if (image && !entry.images.includes(image)) entry.images.push(image)
    const anilist = toPositiveInt(row.anilist?.value)
    if (anilist && !entry.anilistIds.includes(anilist))
      entry.anilistIds.push(anilist)
    const tmdb = toPositiveInt(row.tmdb?.value)
    if (tmdb && !entry.tmdbIds.includes(tmdb)) entry.tmdbIds.push(tmdb)
    out.set(malId, entry)
  }
  for (const entry of out.values()) entry.images.sort()
  return out
}

/** One image per entity (the first, deterministically sorted). */
export const toMediaItems = (
  kind: WikidataKind,
  entries: Iterable<WikidataEntry>
): NewMedia[] => {
  const { entityType, mediaType } = KIND_SPECS[kind]
  const items: NewMedia[] = []
  for (const entry of entries) {
    const src = entry.images[0]
    if (!src) continue
    items.push({
      entityType,
      entityId: entry.malId,
      mediaType,
      src,
      size: null,
      source: WIKIDATA_SOURCE,
      priority: WIKIDATA_PRIORITY,
    })
  }
  return items
}
