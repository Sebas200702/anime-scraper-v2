/** The audit's own verdicts, over the rows the refill added. */
import { tmdbIds, tvdbKeys } from '../foreignArtwork/attribute.js'
import { loadCatalogue } from '../foreignArtwork/data.js'
import { evaluate } from '../foreignArtwork/evaluate.js'
import { fetchMissing, ownerKey } from '../foreignArtwork/ownerCache.js'
import { TMDB_CONCURRENCY, loadTmdbOwner } from '../foreignArtwork/tmdbOwner.js'
import { TVDB_CONCURRENCY, loadTvdbOwner } from '../foreignArtwork/tvdbOwner.js'

export const auditRows = async (rows: { id: number; animeId: number }[]) => {
  const added = new Set(rows.map((row) => row.id))
  const catalogue = await loadCatalogue()
  const ids = [...new Set(rows.map((row) => row.animeId))].filter((id) =>
    catalogue.anime.has(id)
  )
  await fetchMissing(
    ids.flatMap((id) => tvdbKeys(catalogue, id)),
    loadTvdbOwner,
    TVDB_CONCURRENCY
  )
  const tmdb: string[] = []
  for (const id of ids)
    for (const tmdbId of await tmdbIds(catalogue, id))
      tmdb.push(
        ownerKey('tmdb', 'tv', tmdbId),
        ownerKey('tmdb', 'movie', tmdbId)
      )
  await fetchMissing(tmdb, loadTmdbOwner, TMDB_CONCURRENCY)

  const verdicts: Record<string, number> = {}
  const flagged: unknown[] = []
  const covered = new Set<number>()
  for (const id of ids)
    for (const finding of await evaluate(catalogue, id)) {
      const mine = finding.rows.filter((row) => added.has(row.id))
      for (const row of mine) covered.add(row.id)
      if (mine.length === 0) continue
      verdicts[finding.verdict] = (verdicts[finding.verdict] ?? 0) + mine.length
      if (finding.verdict === 'foreign' || finding.verdict === 'review')
        flagged.push({
          malId: id,
          owner: finding.key,
          verdict: finding.verdict,
          evidence: finding.evidence,
          rows: mine.length,
        })
    }
  return {
    rows: added.size,
    unattributed: added.size - covered.size,
    verdicts,
    flagged,
  }
}
