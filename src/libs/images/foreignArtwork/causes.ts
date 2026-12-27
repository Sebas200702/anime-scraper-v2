/** Attributes each foreign finding to a cause, with the evidence to prove it. */
import { anizipReference } from './anizipRef.js'
import { type Cause, findCause } from './cause.js'
import { type Catalogue, relatedAnime } from './data.js'
import type { Finding } from './evaluate.js'
import { judge } from './identity.js'
import { fetchMissing, ownerKey, readOwner } from './ownerCache.js'
import { TVDB_CONCURRENCY, loadTvdbOwner } from './tvdbOwner.js'

const twinKey = (finding: Finding): string | null => {
  const owner = finding.owner
  if (!owner) return null
  const other = {
    series: 'movie',
    movie: owner.provider === 'tmdb' ? 'tv' : 'series',
    tv: 'movie',
  } as const
  return ownerKey(owner.provider, other[owner.kind], owner.id)
}

export const addCauses = async (
  catalogue: Catalogue,
  byAnime: Map<number, Finding[]>
): Promise<Map<Finding, Cause>> => {
  const foreign = [...byAnime.values()]
    .flat()
    .filter((f) => f.verdict === 'foreign' && f.owner)
  const twins = foreign.map(twinKey).filter((key): key is string => !!key)
  await fetchMissing(
    twins.filter((key) => key.startsWith('tvdb-')),
    loadTvdbOwner,
    TVDB_CONCURRENCY
  )
  const causes = new Map<Finding, Cause>()
  const anizip = await anizipReference([
    ...new Set(foreign.map((f) => f.malId)),
  ])
  const queue = [...foreign]
  const worker = async () => {
    for (let finding = queue.shift(); finding; finding = queue.shift()) {
      const anime = catalogue.anime.get(finding.malId)
      const owner = finding.owner
      if (!anime || !owner) continue
      const siblings = byAnime.get(finding.malId) ?? []
      const twin = (await readOwner(twinKey(finding) ?? ''))?.owner
      const verdict =
        twin && judge(anime, twin, relatedAnime(catalogue, anime.malId)).verdict
      causes.set(
        finding,
        findCause({
          anime,
          owner,
          twinMatches: verdict === 'match' || verdict === 'franchise',
          anizipId: anizip.get(anime.malId)?.[owner.provider][0]?.id ?? null,
          fromTvdbOwner: siblings.some(
            (other) =>
              other.verdict === 'foreign' &&
              other.owner?.provider === 'tvdb' &&
              other.owner.links.tmdb === owner.id
          ),
          staleId:
            !finding.storedId &&
            siblings.some(
              (other) =>
                other.storedId &&
                other.owner?.provider === owner.provider &&
                other.verdict !== 'foreign'
            ),
        })
      )
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return causes
}
