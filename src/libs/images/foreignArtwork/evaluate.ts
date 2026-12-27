/** Verdicts of one anime: every title that owns its art or its stored ids. */
import { attribute } from './attribute.js'
import { type Catalogue, type MediaRow, relatedAnime } from './data.js'
import { judge } from './identity.js'
import type { Level } from './level.js'
import { ownerKey, readOwner } from './ownerCache.js'
import type { RefClass } from './reference.js'
import { settleProof } from './settle.js'
import type { Judgement, Owner } from './types.js'

export interface Finding extends Judgement {
  malId: number
  owner: Owner | null
  key: string
  rows: MediaRow[]
  /** The owner id is the one in `anime_external_ids`. */
  storedId: boolean
  /** Keyless mode only. */
  level?: Level
  refClass?: RefClass
  /** Trusted id whose title fits the anime (foreign findings). */
  replacement?: { key: string; source: string }
}

const fine = (finding: { verdict: string }) =>
  finding.verdict === 'match' || finding.verdict === 'franchise'

export const evaluate = async (
  catalogue: Catalogue,
  malId: number
): Promise<Finding[]> => {
  const anime = catalogue.anime.get(malId)
  if (!anime) return []
  const related = relatedAnime(catalogue, malId)
  const stored = catalogue.stored.get(malId)
  const { owned, unattributed } = await attribute(catalogue, malId)

  const make = async (key: string, rows: MediaRow[]): Promise<Finding> => {
    const owner = (await readOwner(key))?.owner ?? null
    const provider = key.split('-')[0] as 'tvdb' | 'tmdb'
    const id = Number(key.split('-')[2])
    return {
      ...(owner
        ? judge(anime, owner, related)
        : { verdict: 'review', evidence: 'provider has no such title' }),
      malId,
      owner,
      key,
      rows,
      storedId: stored?.[provider] === id,
    }
  }
  const findings: Finding[] = []
  for (const [key, rows] of owned) findings.push(await make(key, rows))

  /** A stored id without art: judge the kind the pipeline would read. */
  const addStored = async (keys: string[]) => {
    if (findings.some((f) => keys.includes(f.key))) return
    const options: Finding[] = []
    for (const key of keys)
      if ((await readOwner(key))?.owner) options.push(await make(key, []))
    const chosen = options.find(fine) ?? options[0]
    if (chosen) findings.push(chosen)
    else findings.push(await make(keys[0] as string, []))
  }
  if (stored?.tvdb) {
    const kind = anime.type === 'Movie' ? 'movie' : 'series'
    await addStored([ownerKey('tvdb', kind, stored.tvdb)])
  }
  if (stored?.tmdb) {
    const kinds = ['tv', 'movie'] as const
    const keys = kinds.map((kind) => ownerKey('tmdb', kind, stored.tmdb ?? 0))
    if (anime.type === 'Movie') keys.reverse()
    await addStored(keys)
  }

  // A title the other provider links to a title match is the same work.
  const matched = findings.filter((f) => f.verdict === 'match' && f.owner)
  for (const finding of findings) {
    const owner = finding.owner
    const weak =
      finding.verdict === 'review' || finding.reason === 'different-title'
    if (!owner || !weak) continue
    const via = matched.find(
      (m) =>
        m.owner &&
        m.owner.provider !== owner.provider &&
        (m.owner.links[owner.provider] === owner.id ||
          owner.links[m.owner.provider] === m.owner.id) &&
        (owner.kind === 'movie') === (m.owner.kind === 'movie')
    )
    if (!via) continue
    // TMDB ids came from TVDB remote ids, so only the owner's own link to
    // the match, plus animation, is trusted.
    if (owner.genres.length > 0 && !owner.genres.some((g) => /anim/i.test(g)))
      continue
    finding.verdict = 'match'
    finding.reason = undefined
    finding.evidence = `linked to matched ${via.key}`
  }
  await settleProof(findings, unattributed)
  if (unattributed.length > 0)
    findings.push({
      verdict: 'review',
      evidence: 'no candidate title lists these images',
      malId,
      owner: null,
      key: 'unattributed',
      rows: unattributed,
      storedId: false,
    })
  return findings
}
