import { SOURCE_HOSTS } from '../config/sources.js'
import { RateGate } from '../core/rateGate.js'
import { extractMalId } from '../processors/animeThemes.js'
import { fetchAnimeThemes, fetchAnimeThemesSlugs } from './animeThemes.js'

/**
 * Resuelve el slug de AnimeThemes por id de MAL con la única vía que el
 * scraper usa con éxito (datos de Next.js): la lista `/anime.json` (slug +
 * nombre) da candidatos por título y la ficha `/anime/{slug}.json` confirma el
 * id de MAL en sus recursos. La API pública no sirve (503 de Cloudflare).
 */
export interface SlugEntry {
  slug: string
  name: string
}

const MAX_CANDIDATES = 5

const normalize = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9぀-ヿ一-龯]+/g, '')

/** Slugs cuyo nombre normalizado coincide con alguno de los títulos. */
export const matchSlugCandidates = (
  titles: (string | null | undefined)[],
  list: SlugEntry[]
): string[] => {
  const wanted = new Set(
    titles.map((t) => normalize(t ?? '')).filter((t) => t.length >= 2)
  )
  return list
    .filter((entry) => wanted.has(normalize(entry.name)))
    .map((entry) => entry.slug)
}

export interface ResolveInput {
  animes: { malId: number; titles: (string | null | undefined)[] }[]
  list: SlugEntry[]
  fetchPage: (slug: string) => Promise<{
    pageProps: { anime: { resources: { site: string; link?: string }[] } }
  }>
  gate: { acquire: () => Promise<unknown> }
}

export interface ResolveResult {
  slugs: Map<number, string>
  unresolved: number[]
}

/** Solo acepta una ficha que enlace de vuelta al mismo id de MAL (si no, null). */
export const resolveSlugsByMalId = async ({
  animes,
  list,
  fetchPage,
  gate,
}: ResolveInput): Promise<ResolveResult> => {
  const slugs = new Map<number, string>()
  const unresolved: number[] = []
  for (const { malId, titles } of animes) {
    const hits: string[] = []
    for (const slug of matchSlugCandidates(titles, list).slice(
      0,
      MAX_CANDIDATES
    )) {
      await gate.acquire()
      try {
        const data = await fetchPage(slug)
        if (extractMalId(data.pageProps.anime.resources ?? []) === malId) {
          hits.push(slug)
        }
      } catch {
        // Ficha caída: ese candidato no cuenta.
      }
    }
    // Un solo candidato confirmado; varios = ambiguo y queda sin resolver.
    if (hits.length === 1 && hits[0]) slugs.set(malId, hits[0])
    else unresolved.push(malId)
  }
  return { slugs, unresolved }
}

/** Gate del host de AnimeThemes (cuota de `SOURCE_HOSTS`, salida directa). */
export const animeThemesGate = () => {
  const { host, limits } = SOURCE_HOSTS.animeThemes ?? {
    host: 'animethemes.moe',
    limits: { perSecond: 1, perMinute: 60 },
  }
  const gate = new RateGate()
  return { acquire: () => gate.acquire(`${host}|direct`, limits) }
}

/** Lista de slugs del sitio; falla claro si el formato cambió. */
export const fetchSlugList = async (): Promise<SlugEntry[]> => {
  const response = await fetchAnimeThemesSlugs()
  const list = response?.pageProps?.animeAll
  if (!Array.isArray(list)) {
    throw new Error('AnimeThemes /anime.json sin pageProps.animeAll')
  }
  return list
}

export const fetchSlugPage = (slug: string) =>
  fetchAnimeThemes({ entityId: slug } as never) as ReturnType<
    ResolveInput['fetchPage']
  >
