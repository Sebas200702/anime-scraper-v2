/**
 * Native names, synonyms and members of AnimeThemes artists, through the ids
 * in `artist_external_ids`. Its texts are not read.
 */
import type { Draft, Member } from '../../types/entityFacts.js'
import { emptyDraft, isNativeScript, readValue } from './values.js'

export interface ThemesArtist {
  id: number
  name: { main: string; native: string | null }
  synonyms: ({ text?: string | null } | string)[]
  members: { edges: { node: { id: number } }[] }
  groups: { edges: { node: { id: number } }[] }
}

export interface ThemesLink {
  artistId: number
  animethemesId: number
  hasMalId: boolean
}

/** One row per AnimeThemes artist: the only one, or the only one with a MAL id. */
const winners = (links: ThemesLink[]): Map<number, number> => {
  const rows = new Map<number, ThemesLink[]>()
  for (const link of links)
    rows.set(link.animethemesId, [
      ...(rows.get(link.animethemesId) ?? []),
      link,
    ])
  const out = new Map<number, number>()
  for (const [id, all] of rows) {
    const withMal = all.filter((l) => l.hasMalId)
    const pick = all.length === 1 ? all : withMal
    if (pick.length === 1) out.set(id, pick[0]!.artistId)
  }
  return out
}

const draftOf = (artist: ThemesArtist): Draft => {
  const draft = emptyDraft()
  const native = artist.name.native?.trim()
  if (native && isNativeScript(native)) draft.columns.name_native = native
  for (const synonym of artist.synonyms) {
    const text = typeof synonym === 'string' ? synonym : synonym.text
    const value = readValue(text ?? '')
    if (value) draft.facts.push({ kind: 'alias', value, source: 'animethemes' })
  }
  return draft
}

export const matchArtists = (
  artists: ThemesArtist[],
  links: ThemesLink[]
): { drafts: Map<number, Draft>; members: Member[] } => {
  const ours = winners(links)
  const drafts = new Map<number, Draft>()
  const members = new Map<string, Member>()
  const join = (group?: number, member?: number) => {
    if (!group || !member || group === member) return
    members.set(`${group}|${member}`, {
      group,
      member,
      source: 'animethemes',
    })
  }
  for (const artist of artists) {
    const id = ours.get(artist.id)
    if (id) drafts.set(id, draftOf(artist))
    for (const { node } of artist.members.edges) join(id, ours.get(node.id))
    for (const { node } of artist.groups.edges) join(ours.get(node.id), id)
  }
  return { drafts, members: [...members.values()] }
}
