export const MANGADEX_SOURCE = 'mangadex'
/** After MAL (25) and TVDB (30): real cover art, but a name-searched match. */
export const MANGADEX_PRIORITY = 35
export const MANGADEX_API = 'https://api.mangadex.org'
export const MANGADEX_COVERS = 'https://uploads.mangadex.org/covers'
/** Cap of MangaDex cover rows kept per manga (main cover + volume covers). */
export const MAX_COVERS_PER_MANGA = 5

export interface MangadexManga {
  id?: string
  attributes?: { links?: Record<string, string> | null }
  relationships?: {
    type?: string
    id?: string
    attributes?: { fileName?: string; volume?: string | null }
  }[]
}

export interface MangadexList<T> {
  result?: string
  data?: T[]
}

export interface VerifiedManga {
  mangaId: string
  mainCover?: string
}

export type SearchOutcome =
  | { kind: 'match'; manga: VerifiedManga }
  | { kind: 'none' }
  | { kind: 'ambiguous' }

const SAFE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SAFE_FILE = /^[\w-]+\.(jpe?g|png|webp|gif)$/i

/**
 * A search hit counts only when its own `links.mal` equals OUR MAL id: the
 * title search just proposes candidates, the link is the identity proof.
 */
export const verifySearch = (
  malId: number,
  json: MangadexList<MangadexManga>
): SearchOutcome => {
  const hits = (json.data ?? []).filter(
    (m) =>
      m.id &&
      SAFE_ID.test(m.id) &&
      String(m.attributes?.links?.mal ?? '') === String(malId)
  )
  const ids = [...new Set(hits.map((m) => m.id as string))]
  if (ids.length === 0) return { kind: 'none' }
  if (ids.length > 1) return { kind: 'ambiguous' }
  const hit = hits[0] as MangadexManga
  const cover = hit.relationships?.find((r) => r.type === 'cover_art')
  const file = cover?.attributes?.fileName
  return {
    kind: 'match',
    manga: {
      mangaId: ids[0] as string,
      mainCover: file && SAFE_FILE.test(file) ? file : undefined,
    },
  }
}

/** Volume covers from `/cover?manga[]=` (volume ascending, distinct files). */
export const parseCoverList = (
  mangaId: string,
  json: MangadexList<{
    attributes?: { fileName?: string; volume?: string | null }
    relationships?: { type?: string; id?: string }[]
  }>
): string[] => {
  const files: string[] = []
  for (const cover of json.data ?? []) {
    const belongs = cover.relationships?.some(
      (r) => r.type === 'manga' && r.id === mangaId
    )
    const file = cover.attributes?.fileName
    if (belongs === false || !file || !SAFE_FILE.test(file)) continue
    if (!files.includes(file)) files.push(file)
  }
  return files
}

/** `.512.jpg` is the 512 px rendition MangaDex generates for every cover. */
export const coverUrl = (mangaId: string, fileName: string): string =>
  `${MANGADEX_COVERS}/${mangaId}/${fileName}.512.jpg`

/** Main cover first, then volume covers, capped. */
export const selectCovers = (
  mangaId: string,
  mainCover: string | undefined,
  volumeCovers: string[],
  max = MAX_COVERS_PER_MANGA
): string[] => {
  const ordered = [...(mainCover ? [mainCover] : []), ...volumeCovers]
  return [...new Set(ordered)].slice(0, max).map((f) => coverUrl(mangaId, f))
}

export const searchUrl = (title: string): string => {
  const params = new URLSearchParams({ title, limit: '10' })
  params.append('includes[]', 'cover_art')
  for (const rating of ['safe', 'suggestive', 'erotica', 'pornographic'])
    params.append('contentRating[]', rating)
  return `${MANGADEX_API}/manga?${params}`
}

export const coverListUrl = (mangaId: string): string => {
  const params = new URLSearchParams({ limit: '100' })
  params.append('manga[]', mangaId)
  params.append('order[volume]', 'asc')
  return `${MANGADEX_API}/cover?${params}`
}
