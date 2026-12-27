/** Builds every entity's record from all sources, then writes it fill-only. */
import type {
  Draft,
  EntityKind,
  Member,
  Target,
} from '../../types/entityFacts.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import {
  type ThemesArtist,
  type ThemesLink,
  matchArtists,
} from './animethemes.js'
import { readBiography } from './biography.js'
import { mergeDrafts } from './draft.js'
import { lookupClaims } from './lookup.js'
import { type Claimed, dropShared } from './social.js'
import { draftFromClaims } from './wikidata.js'

export interface Sources {
  client: Pick<SparqlClient, 'query'>
  targets: (kind: EntityKind) => Promise<Target[]>
  themes: ThemesArtist[]
  themesLinks: ThemesLink[]
  /** Profile links already stored, of staff and artists. */
  held: Claimed[]
  log: (line: string) => void
}

export interface Built {
  records: { kind: EntityKind; target: Target; draft: Draft; item?: string }[]
  members: Member[]
  links: { id: number; person: number; site: string; url: string }[]
  stats: Record<string, unknown>
}

const isEmpty = (d: Draft) =>
  Object.keys(d.columns).length + d.facts.length + d.ids.length === 0

export const buildRecords = async (
  kinds: EntityKind[],
  sources: Sources
): Promise<Built> => {
  const themes = matchArtists(sources.themes, sources.themesLinks)
  const out: Built = { records: [], members: [], links: [], stats: {} }
  const links: Built['links'] = []
  const members = new Map<string, Member>()
  if (kinds.includes('artist'))
    for (const m of themes.members) members.set(`${m.group}|${m.member}`, m)
  for (const kind of kinds) {
    const targets = await sources.targets(kind)
    const { found, ...counts } = await lookupClaims(
      kind,
      targets,
      sources.client,
      sources.log
    )
    const artistOf = new Map(
      [...found].map(([id, { item }]) => [item, id] as const)
    )
    for (const target of targets) {
      const hit = found.get(target.id)
      const drafts: Draft[] = []
      if (hit)
        drafts.push(draftFromClaims(kind, hit.item, hit.claims, target.name))
      if (target.about && kind !== 'studio' && kind !== 'magazine') {
        const bio = readBiography(kind, target.about)
        for (const link of kind === 'staff' ? bio.links : [])
          links.push({ ...link, id: target.id, person: target.id })
        drafts.push(bio)
      }
      const themed =
        kind === 'artist' ? themes.drafts.get(target.id) : undefined
      if (themed) drafts.push(themed)
      if (kind === 'artist' && hit)
        for (const [prop, list] of hit.claims) {
          if (prop !== 'member_of' && prop !== 'has_part') continue
          for (const { value } of list.values()) {
            const other = artistOf.get(value.split('/').pop() as string)
            if (!other || other === target.id) continue
            const [group, member] =
              prop === 'member_of' ? [other, target.id] : [target.id, other]
            const key = `${group}|${member}`
            if (!members.has(key))
              members.set(key, { group, member, source: 'wikidata' })
          }
        }
      const draft = mergeDrafts(kind, target.name, drafts)
      if (!isEmpty(draft))
        out.records.push({ kind, target, draft, item: hit?.item })
    }
    out.stats[kind] = {
      targets: targets.length,
      matched: found.size,
      ...counts,
    }
    sources.log(`${kind}: built`)
  }
  out.members = [...members.values()]
  out.links = dropShared(links, sources.held)
  out.stats.links = { read: links.length, kept: out.links.length }
  return out
}
