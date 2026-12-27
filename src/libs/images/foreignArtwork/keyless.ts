/** Audit with public evidence only: reference mappings and Wikidata. */
import { anizipReference } from './anizipRef.js'
import type { Cause } from './cause.js'
import { findCause } from './cause.js'
import { type Catalogue, relatedAnime } from './data.js'
import type { Finding } from './evaluate.js'
import { judge } from './identity.js'
import { levelOf } from './level.js'
import { animeNames, keysOf } from './names.js'
import { ownerResolver } from './owners.js'
import { type RefIds, type Reference, classify } from './reference.js'
import { type Used, kindsOf, usagesOf } from './usage.js'
import { wikidataByMal, wikidataOwners } from './wikidata.js'

export const auditKeyless = async (
  catalogue: Catalogue,
  reference: Reference,
  ids: number[]
) => {
  const used = new Map(ids.map((id) => [id, usagesOf(catalogue, id)]))
  const byMal = await wikidataByMal(ids)
  const trusted = (id: number) => [reference.byMal.get(id), byMal.get(id)]
  const unsettled = ids.filter((id) =>
    used.get(id)?.usages.some((u) => classify(u, trusted(id)) !== 'confirmed')
  )
  const anizip = await anizipReference(unsettled)

  const keys = [...used.values()].flatMap(({ usages }) =>
    usages.flatMap((u) =>
      kindsOf(u).map((kind) => `${u.provider}-${kind}-${u.id}`)
    )
  )
  const ownerOf = ownerResolver(
    catalogue,
    reference,
    await wikidataOwners(keys)
  )
  const users = new Map<string, number[]>()
  for (const [malId, { usages }] of used)
    for (const u of usages) {
      const key = `${u.provider}-${u.id}`
      users.set(key, [...(users.get(key) ?? []), malId])
    }

  const causes = new Map<Finding, Cause>()
  const findings: Finding[] = []
  for (const malId of ids) {
    const anime = catalogue.anime.get(malId)
    const entry = used.get(malId)
    if (!anime || !entry) continue
    const related = relatedAnime(catalogue, malId)
    const mine = keysOf(animeNames(anime))
    const family = new Set([malId, ...related.map((other) => other.malId)])
    const own: [Finding, Used][] = []
    for (const usage of entry.usages) {
      const owners = kindsOf(usage).map((kind) =>
        ownerOf(`${usage.provider}-${kind}-${usage.id}`)
      )
      const judgements = owners.map((owner) => {
        if (!owner) return null
        if (owner.malIds.some((id) => family.has(id) && id !== malId))
          return {
            verdict: 'franchise' as const,
            evidence: 'owner lists a related anime',
          }
        return judge(anime, owner, related)
      })
      const fine = judgements.find(
        (j) => j?.verdict === 'match' || j?.verdict === 'franchise'
      )
      const foreignAt = judgements.findIndex((j) => j?.verdict === 'foreign')
      let refClass = classify(usage, trusted(malId))
      // ani.zip may be where the id came from: it never outvotes an owner.
      if (refClass === 'unreferenced') {
        const second = classify(usage, [anizip.get(malId)])
        if (!(second === 'confirmed' && foreignAt >= 0)) refClass = second
      }
      const strangers = (users.get(`${usage.provider}-${usage.id}`) ?? [])
        .filter((id) => !family.has(id))
        .filter((id) => {
          const other = catalogue.anime.get(id)
          return (
            other &&
            ![...keysOf(animeNames(other))].some((key) => mine.has(key))
          )
        }).length
      let level = levelOf(refClass, judgements, strangers)
      // The pipeline asked TMDB `tv` first: a movie may carry a show's art.
      const show = judgements[0]
      if (
        level === 'legitimate' &&
        anime.type === 'Movie' &&
        usage.provider === 'tmdb' &&
        usage.rows.length > 0 &&
        show?.verdict === 'foreign' &&
        (trusted(malId) as (RefIds | undefined)[]).some((r) =>
          r?.tmdb.some((t) => t.kind === 'movie' && t.id === usage.id)
        )
      )
        level = 'suspected'
      const at = level === 'legitimate' ? -1 : foreignAt
      const owner = owners[at >= 0 ? at : owners.findIndex(Boolean)] ?? null
      const chosen = at >= 0 ? judgements[at] : fine
      const finding: Finding = {
        malId,
        owner,
        key: `${usage.provider}-${usage.kind ?? 'any'}-${usage.id}`,
        rows: usage.rows,
        storedId: usage.storedId,
        level,
        refClass,
        verdict:
          level === 'proven'
            ? 'foreign'
            : level === 'legitimate'
              ? (fine?.verdict ?? 'match')
              : 'review',
        reason: chosen?.reason,
        evidence:
          chosen?.evidence ??
          `reference ${refClass}, ${strangers} unrelated users of the id`,
      }
      own.push([finding, usage])
    }
    for (const [finding, usage] of own) {
      findings.push(finding)
      const owner = finding.owner
      if (!owner || !finding.reason) continue
      const twin = kindsOf({ ...usage, kind: null }).find(
        (kind) => kind !== owner.kind
      )
      const twinKey = `${usage.provider}-${twin}-${usage.id}`
      const other = ownerOf(twinKey)
      const twinVerdict = other && judge(anime, other, related).verdict
      causes.set(
        finding,
        findCause({
          anime,
          owner,
          twinMatches:
            twinVerdict === 'match' ||
            classify(
              { provider: usage.provider, kind: twin ?? null, id: usage.id },
              trusted(malId)
            ) === 'confirmed',
          anizipId: anizip.get(malId)?.[usage.provider][0]?.id ?? null,
          fromTvdbOwner: false,
          staleId:
            !usage.storedId &&
            own.some(
              ([f, u]) =>
                u.storedId &&
                u.provider === usage.provider &&
                f.level === 'legitimate'
            ),
        })
      )
    }
    if (entry.unattributed.length > 0)
      findings.push({
        malId,
        owner: null,
        key: 'unattributed',
        rows: entry.unattributed,
        storedId: false,
        level: 'unknown',
        verdict: 'review',
        evidence: 'URL names no title; needs the provider artwork list',
      })
  }
  return { findings, causes }
}
