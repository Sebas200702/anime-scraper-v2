/** The few TMDB reads of the studio logo run, cached, one at a time. */
import type { Company } from './match.js'

const API = 'https://api.themoviedb.org/3'
const IMAGE = 'https://image.tmdb.org/t/p/original'
const ANIMATION = 16
/** Under 5 requests per second. */
const PAUSE_MS = 250

export interface TmdbDeps {
  key: string
  fetch: (url: string) => Promise<Response>
  sleep: (ms: number) => Promise<unknown>
  read: (name: string) => Promise<string | null>
  write: (name: string, text: string) => Promise<void>
}

export interface Logo {
  file_path: string
  file_type?: string
  vote_average?: number
  vote_count?: number
  width?: number
}

interface Work {
  genres?: { id: number }[]
  production_companies?: Company[]
}

/** The best rated PNG or SVG, as the URL TMDB serves it. */
export const pickLogo = (logos: Logo[]): string | null => {
  const [best] = logos
    .filter((l) => l.file_type === '.png' || l.file_type === '.svg')
    .sort(
      (a, b) =>
        (b.vote_average ?? 0) - (a.vote_average ?? 0) ||
        (b.vote_count ?? 0) - (a.vote_count ?? 0) ||
        (b.width ?? 0) - (a.width ?? 0) ||
        a.file_path.localeCompare(b.file_path)
    )
  return best ? `${IMAGE}${best.file_path}` : null
}

export const createTmdb = (deps: TmdbDeps) => {
  /** `null` for 404. Any other failure stops the run, 429 included. */
  const get = async <T>(path: string): Promise<T | null> => {
    const file = `${path.replace(/\//g, '-')}.json`
    const cached = await deps.read(file)
    if (cached !== null) return JSON.parse(cached) as T | null
    await deps.sleep(PAUSE_MS)
    const res = await deps.fetch(
      `${API}/${path}?api_key=${encodeURIComponent(deps.key)}`
    )
    if (!res.ok && res.status !== 404)
      throw new Error(`TMDB ${path}: HTTP ${res.status}`)
    const body = res.ok ? ((await res.json()) as T) : null
    await deps.write(file, JSON.stringify(body))
    return body
  }

  return {
    /**
     * A TMDB id names a series and another movie: only the animated record is
     * taken, the kind the anime type suggests first.
     */
    async companies(tmdbId: number, movie: boolean): Promise<Company[]> {
      for (const kind of movie ? ['movie', 'tv'] : ['tv', 'movie']) {
        const work = await get<Work>(`${kind}/${tmdbId}`)
        if (work?.genres?.some((g) => g.id === ANIMATION))
          return (work.production_companies ?? []).map(({ id, name }) => ({
            id,
            name,
          }))
      }
      return []
    },
    async logo(companyId: number): Promise<string | null> {
      const images = await get<{ logos?: Logo[] }>(
        `company/${companyId}/images`
      )
      return pickLogo(images?.logos ?? [])
    },
  }
}
