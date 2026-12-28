/**
 * The "two studios claim one company" check needs every studio that could
 * claim it, not only the due ones. A claim needs an agreeing name, so those
 * are the studios to read beside the due ones.
 */
import { type Company, coreName } from '../../images/studios/match.js'
import type { StudioRow } from '../../images/studios/run.js'

const keys = (names: string[]) => names.map(coreName).filter(Boolean)

export const withRivals = async (
  due: StudioRow[],
  catalog: StudioRow[],
  companies: (tmdbId: number, movie: boolean) => Promise<Company[]>
): Promise<StudioRow[]> => {
  const claimable = new Set<string>()
  for (const studio of due) {
    const own = new Set(keys(studio.names))
    for (const work of studio.anime)
      for (const company of await companies(work.tmdbId, work.movie))
        if (own.has(coreName(company.name)))
          claimable.add(coreName(company.name))
  }
  const listed = new Set(due.map((s) => s.producerId))
  return [
    ...due,
    ...catalog.filter(
      (s) =>
        !listed.has(s.producerId) && keys(s.names).some((k) => claimable.has(k))
    ),
  ]
}
