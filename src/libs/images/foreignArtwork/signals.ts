/**
 * The public mappings as a second, independent signal on keyed verdicts, and
 * the trusted id that could replace a foreign one.
 */
import { anizipReference } from './anizipRef.js'
import { type Catalogue, relatedAnime } from './data.js'
import type { Finding } from './evaluate.js'
import { judge } from './identity.js'
import { fetchMissing, ownerKey, readOwner } from './ownerCache.js'
import { type RefIds, type Reference, classify } from './reference.js'
import { TMDB_CONCURRENCY, loadTmdbOwner } from './tmdbOwner.js'
import { TVDB_CONCURRENCY, loadTvdbOwner } from './tvdbOwner.js'
import type { Provider } from './types.js'
import { wikidataByMal } from './wikidata.js'

const SOURCES = ['fribb', 'wikidata', 'anizip'] as const

const providerOf = (finding: Finding): Provider | null =>
  finding.owner?.provider ?? null

/** Sets `refClass` on every finding; returns the ids each source lists. */
export const addReferenceSignal = async (
  catalogue: Catalogue,
  reference: Reference,
  ids: number[],
  findings: Finding[]
) => {
  const wikidata = await wikidataByMal(ids)
  const trusted = (id: number) => [reference.byMal.get(id), wikidata.get(id)]
  const usageOf = (f: Finding) =>
    f.owner && {
      provider: f.owner.provider,
      kind: f.owner.kind,
      id: f.owner.id,
    }
  const unsettled = findings.filter((f) => {
    const usage = usageOf(f)
    return usage && classify(usage, trusted(f.malId)) !== 'confirmed'
  })
  const anizip = await anizipReference([
    ...new Set(unsettled.map((f) => f.malId)),
  ])
  for (const finding of findings) {
    const usage = usageOf(finding)
    if (!usage) continue
    let refClass = classify(usage, trusted(finding.malId))
    // ani.zip may be where the id came from: it never outvotes an owner.
    if (refClass === 'unreferenced') {
      const second = classify(usage, [anizip.get(finding.malId)])
      if (second !== 'confirmed' || finding.verdict !== 'foreign')
        refClass = second
    }
    finding.refClass = refClass
    // A trusted mapping also settles a record that lists no genres.
    if (refClass === 'confirmed' && finding.evidence.startsWith('no genres,'))
      finding.verdict = 'match'
    // A trusted mapping naming this very id outweighs a title difference.
    if (refClass === 'confirmed' && finding.verdict === 'foreign') {
      finding.verdict = 'review'
      finding.reason = undefined
      finding.evidence = `reference lists this id: ${finding.evidence}`
    }
  }
  return (malId: number): (RefIds | undefined)[] => [
    ...trusted(malId),
    anizip.get(malId),
  ]
}

/** For each foreign finding, a reference or sibling id whose title fits. */
export const addReplacements = async (
  catalogue: Catalogue,
  findings: Finding[],
  referencesOf: (malId: number) => (RefIds | undefined)[]
) => {
  const foreign = findings.filter((f) => f.verdict === 'foreign')
  const candidates = (finding: Finding) => {
    const provider = providerOf(finding)
    if (!provider) return []
    const siblings = findings
      .filter(
        (f) =>
          f.malId === finding.malId &&
          f.verdict === 'match' &&
          providerOf(f) === provider
      )
      .map((f) => ({ key: f.key, source: 'own-art' }))
    const listed = referencesOf(finding.malId).flatMap((ids, index) =>
      (ids?.[provider] ?? []).map((ref) => ({
        key: ownerKey(provider, ref.kind, ref.id),
        source: SOURCES[index] as string,
      }))
    )
    return [...siblings, ...listed].filter((c) => c.key !== finding.key)
  }
  const keys = foreign.flatMap((f) => candidates(f).map((c) => c.key))
  await fetchMissing(
    keys.filter((key) => key.startsWith('tvdb-')),
    loadTvdbOwner,
    TVDB_CONCURRENCY
  )
  await fetchMissing(
    keys.filter((key) => key.startsWith('tmdb-')),
    loadTmdbOwner,
    TMDB_CONCURRENCY
  )
  for (const finding of foreign) {
    const anime = catalogue.anime.get(finding.malId)
    if (!anime) continue
    const related = relatedAnime(catalogue, finding.malId)
    for (const candidate of candidates(finding)) {
      const owner = (await readOwner(candidate.key))?.owner
      const verdict = owner && judge(anime, owner, related).verdict
      if (verdict !== 'match' && verdict !== 'franchise') continue
      finding.replacement = candidate
      break
    }
  }
}
