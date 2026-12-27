/** Signals about animation that provider genres do not settle. */
import { animeNames, titleKey } from './names.js'
import type { AnimeInfo, Owner } from './types.js'

export const startGap = (anime: AnimeInfo, owner: Owner): number =>
  !anime.year || !owner.year ? 0 : Math.abs(anime.year - owner.year)

/**
 * An East Asian title without the Animation genre that the anime's name only
 * extends ("X" for "X SC"): providers miss that genre.
 */
export const extendsName = (anime: AnimeInfo, owner: Owner): string | null => {
  if (!/^(ja|jpn|zh|zho|ko|kor|cn)$/.test(owner.language ?? '')) return null
  if (startGap(anime, owner) > 1) return null
  for (const mine of animeNames(anime))
    for (const theirs of owner.names) {
      const b = titleKey(theirs)
      if (b.length >= 8 && titleKey(mine) !== b && titleKey(mine).startsWith(b))
        return `no animation genre, but "${theirs}" opens "${mine}"`
    }
  return null
}

/**
 * Something in the record itself shows that a title without genres is
 * animation. A curated or reference id links a series; it never proves this.
 */
export const shownAnimated = (owner: Owner): boolean =>
  owner.malIds.length > 0 || !!owner.links.anidb
