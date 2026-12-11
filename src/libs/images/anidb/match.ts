import { looseNameKey, strictNameKey } from './names.js'
import type { AnidbCharacter } from './parse.js'

export interface CastMember {
  characterId: number
  name: string
}

export interface CharacterMatch {
  characterId: number
  anidbId: number
  picture: string
}

export interface MatchResult {
  matches: CharacterMatch[]
  ambiguous: number
  noPicture: number
}

type KeyFn = (name: string) => string

const group = <T>(items: T[], key: (item: T) => string) => {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    if (!k) continue
    map.set(k, [...(map.get(k) ?? []), item])
  }
  return map
}

/**
 * Matches our cast to an AniDB cast by name inside ONE work. A pair is
 * accepted only when its key is unique on both sides; strict keys go first,
 * then the long-vowel-tolerant keys for what is left. A key that was
 * ambiguous in the strict tier is never retried loosely.
 */
export const matchCast = (
  cast: CastMember[],
  anidb: AnidbCharacter[]
): MatchResult => {
  const unique = [...new Map(cast.map((c) => [c.characterId, c])).values()]
  const ours = new Set(unique)
  const theirs = new Set(anidb)
  const result: MatchResult = { matches: [], ambiguous: 0, noPicture: 0 }
  const blocked = new Set<string>()

  for (const keyFn of [strictNameKey, looseNameKey] as KeyFn[]) {
    const mine = group([...ours], (c) => keyFn(c.name))
    const other = group([...theirs], (c) => keyFn(c.name))
    for (const [key, ourList] of mine) {
      const theirList = other.get(key)
      if (!theirList || blocked.has(key)) continue
      if (ourList.length > 1 || theirList.length > 1) {
        result.ambiguous++
        for (const c of ourList) blocked.add(strictNameKey(c.name))
        for (const c of theirList) blocked.add(strictNameKey(c.name))
        blocked.add(key)
        continue
      }
      const [mineOne, theirOne] = [ourList[0]!, theirList[0]!]
      ours.delete(mineOne)
      theirs.delete(theirOne)
      if (!theirOne.picture) {
        result.noPicture++
        continue
      }
      result.matches.push({
        characterId: mineOne.characterId,
        anidbId: theirOne.id,
        picture: theirOne.picture,
      })
    }
  }
  return result
}
