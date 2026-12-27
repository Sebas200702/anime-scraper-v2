/** Rows that are related without being one artist. */
import type { ArtistRow, Ident, ThemesEntry } from '../../types/artistMerge.js'
import {
  creditParts,
  fold,
  nameKeys,
  outerName,
  parseName,
  sameName,
} from './names.js'

export const ident = ({ id, name, malId }: ArtistRow): Ident => ({
  id,
  name,
  malId,
})

export const shares = (a: ArtistRow, b: ArtistRow): boolean =>
  b.anime.some((n) => a.anime.includes(n))

const key = (name: string) => nameKeys(parseName(name).base)[0]

/**
 * How AnimeThemes lists `member` under `group`: one of its people, or a
 * "group" of one that is only the person's stage name.
 */
export const memberCheck = (themes: ThemesEntry[]) => {
  const byId = new Map(themes.map((t) => [t.id, t]))
  const pairs = new Map<string, number>()
  for (const group of themes)
    for (const id of group.memberIds)
      for (const a of byId.get(id)?.names ?? [])
        for (const g of group.names)
          pairs.set(
            `${nameKeys(a)[0]}|${nameKeys(g)[0]}`,
            group.memberIds.length
          )
  return (member: ArtistRow, group: ArtistRow): 'member' | 'stage' | null => {
    const size = pairs.get(`${key(member.name)}|${key(group.name)}`)
    if (size === undefined) return null
    if (sameName(outerName(member.name), outerName(group.name))) return null
    const stageName =
      size === 1 && member.aliases.some((a) => sameName(a, group.name))
    return stageName ? 'stage' : 'member'
  }
}

/** The one artist each part of a collaboration credit names. */
export const collabParts = (
  row: ArtistRow,
  named: (folded: string) => ArtistRow[]
): Ident[] => {
  const parts = creditParts(row.name)
  if (parts.length < 2) return []
  return parts.flatMap((part) => {
    const matches = named(fold(part)).filter(
      (a) => a.id !== row.id && shares(a, row)
    )
    return matches.length === 1 ? [ident(matches[0]!)] : []
  })
}
