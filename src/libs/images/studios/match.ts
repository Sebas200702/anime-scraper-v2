/**
 * Which TMDB company is a studio: the id comes from productions both hold,
 * and the name must agree. Never by name alone, never by co-production alone.
 */
export interface Company {
  id: number
  name: string
}

export interface Studio {
  producerId: number
  /** Every title of the studio, the default one first. */
  names: string[]
  /** The companies TMDB lists for each anime of the studio. */
  works: { animeId: number; companies: Company[] }[]
}

export type StudioMatch = {
  producerId: number
  name: string
} & (
  | { status: 'none' }
  | {
      status: 'matched' | 'doubtful'
      companyId: number
      companyName: string
      shared: number
      reason?: string
    }
)

const LEGAL = /\b(incorporated|inc|co|ltd|llc|corporation|corp|gmbh|kk)\b/g
const GENERIC =
  /\b(studios?|animation|anime|pictures|works|production|productions|entertainment|film|films|the)\b/g

const words = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    // "I.G" and "A.C.G.T" stay one word
    .replace(/\./g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(LEGAL, ' ')

export const normalizeName = (name: string): string =>
  words(name).replace(/ /g, '')

export const coreName = (name: string): string =>
  words(name).replace(GENERIC, ' ').replace(/ /g, '')

const exactly = (a: string, b: string) =>
  a.normalize('NFKC').trim().toLowerCase() ===
  b.normalize('NFKC').trim().toLowerCase()

const agreeing = (studio: Studio, key: (name: string) => string) => {
  const names = new Set(studio.names.map(key).filter(Boolean))
  const found = new Map<number, { company: Company; anime: Set<number> }>()
  for (const work of studio.works)
    for (const company of work.companies) {
      if (!names.has(key(company.name))) continue
      const entry = found.get(company.id) ?? { company, anime: new Set() }
      entry.anime.add(work.animeId)
      found.set(company.id, entry)
    }
  return [...found.values()].sort(
    (a, b) => b.anime.size - a.anime.size || a.company.id - b.company.id
  )
}

const matchOne = (studio: Studio): StudioMatch => {
  const base = { producerId: studio.producerId, name: studio.names[0] ?? '' }
  const strict = agreeing(studio, normalizeName)
  const found = strict.length ? strict : agreeing(studio, coreName)
  const best = found[0]
  if (!best) return { ...base, status: 'none' }
  const { company, anime } = best
  const exact = studio.names.some((n) => exactly(n, company.name))
  const reason = !strict.length
    ? 'name differs by a generic word'
    : found.length > 1
      ? 'several companies agree'
      : anime.size < 2 && !exact
        ? 'one anime, name not exact'
        : undefined
  return {
    ...base,
    status: reason ? 'doubtful' : 'matched',
    companyId: company.id,
    companyName: company.name,
    shared: anime.size,
    ...(reason ? { reason } : {}),
  }
}

export const matchStudios = (studios: Studio[]): StudioMatch[] => {
  const matches = studios.map(matchOne)
  const claims = new Map<number, number>()
  for (const m of matches)
    if (m.status === 'matched')
      claims.set(m.companyId, (claims.get(m.companyId) ?? 0) + 1)
  return matches.map((m) =>
    m.status === 'matched' && claims.get(m.companyId)! > 1
      ? { ...m, status: 'doubtful', reason: 'two studios claim the company' }
      : m
  )
}
