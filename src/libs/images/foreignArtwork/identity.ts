import {
  animeNames,
  isWordPrefix,
  keysOf,
  mainTitle,
  sharesStem,
  similarity,
  stripSuffix,
  titleKey,
} from './names.js'
import type { AnimeInfo, Judgement, Owner } from './types.js'

/** `null` when the provider lists no genres. */
export const isAnimated = (owner: Owner): boolean | null =>
  owner.genres.length === 0
    ? null
    : owner.genres.some((genre) => /anime|animation/i.test(genre))

const yearGap = (anime: AnimeInfo, owner: Owner): number => {
  if (!anime.year || !owner.year) return 0
  if (anime.year < owner.year) return owner.year - anime.year
  return Math.max(0, anime.year - Math.max(owner.endYear ?? 0, owner.year))
}

const startGap = (anime: AnimeInfo, owner: Owner): number =>
  !anime.year || !owner.year ? 0 : Math.abs(anime.year - owner.year)

const sharedName = (names: readonly string[], keys: Set<string>) =>
  names.find((name) => keys.has(titleKey(name)))

/** The anime itself: same name and a compatible year. */
export const isSameTitle = (anime: AnimeInfo, owner: Owner): boolean =>
  startGap(anime, owner) <= 1 &&
  !!sharedName(animeNames(anime), keysOf(owner.names))

const franchiseEvidence = (
  anime: AnimeInfo,
  owner: Owner,
  related: readonly AnimeInfo[]
): string | null => {
  const series = owner.kind !== 'movie'
  if (owner.provider === 'tvdb' && series) {
    if (anime.refTvdbId === owner.id) return 'curated series mapping'
    const via = related.find((other) => other.refTvdbId === owner.id)
    if (via) return `curated series mapping of related ${via.malId}`
  }
  const keys = keysOf(owner.names)
  const names = animeNames(anime)
  if (series && sharedName(names, keys) && yearGap(anime, owner) <= 1)
    return 'same title inside the run of the series'
  // Only a removed suffix counts: an identical title outside the run of the
  // series is a remake.
  const suffixed = names.filter((name) => stripSuffix(name) !== name)
  const stripped = sharedName(suffixed.map(stripSuffix), keys)
  if (stripped && series) return `series of "${stripped}" without its suffix`
  for (const other of related) {
    const found = sharedName(animeNames(other).map(stripSuffix), keys)
    if (!found) continue
    if (series || startGap(other, owner) <= 1)
      return `related ${other.malId} "${other.title}" is "${found}"`
  }
  return null
}

/** A partial or near name: a hint that blocks a `foreign` verdict. */
const nearName = (anime: AnimeInfo, owner: Owner): string | null => {
  for (const mine of animeNames(anime))
    for (const theirs of owner.names) {
      const a = titleKey(mine)
      const b = titleKey(theirs)
      if (!a || !b) continue
      if (isWordPrefix(theirs, mine)) return `"${theirs}" opens "${mine}"`
      if (titleKey(mainTitle(mine)) === b) return `subtitle of "${theirs}"`
      if (a !== b && similarity(a, b) >= 0.75) return `near "${theirs}"`
      if (sharesStem(mine, theirs)) return `same franchise as "${theirs}"`
    }
  return null
}

/**
 * An East Asian title without the Animation genre that the anime's name only
 * extends ("X" for "X SC"): providers miss that genre.
 */
const extendsName = (anime: AnimeInfo, owner: Owner): string | null => {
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

export const judge = (
  anime: AnimeInfo,
  owner: Owner,
  related: readonly AnimeInfo[]
): Judgement => {
  const label = `${owner.names[0] ?? '?'} (${owner.year ?? '?'})`
  if (owner.malIds.includes(anime.malId))
    return { verdict: 'match', evidence: 'provider lists this MAL id' }
  const animated = isAnimated(owner)
  const same = isSameTitle(anime, owner)
  if (animated === false) {
    const extended = extendsName(anime, owner)
    if (extended) return { verdict: 'review', evidence: extended }
    if (same)
      return {
        verdict: 'review',
        evidence: `same title and year, no animation genre: ${label}`,
      }
    return {
      verdict: 'foreign',
      reason: 'live-action',
      evidence: `${label} genres ${owner.genres.join('/')}`,
    }
  }
  if (same) return { verdict: 'match', evidence: `same title: ${label}` }
  const franchise = franchiseEvidence(anime, owner, related)
  if (franchise) return { verdict: 'franchise', evidence: franchise }
  if (keysOf(owner.names).size === 0)
    return { verdict: 'review', evidence: 'no comparable name' }
  if (sharedName(animeNames(anime), keysOf(owner.names))) {
    // Movie years differ by re-release or compilation; a series far off in
    // time is a remake.
    if (owner.kind !== 'movie' && yearGap(anime, owner) >= 3)
      return {
        verdict: 'foreign',
        reason: 'year-gap',
        evidence: `same title ${label}, anime ${anime.year}`,
      }
    return { verdict: 'review', evidence: `same title, years apart: ${label}` }
  }
  const near = nearName(anime, owner)
  if (near) return { verdict: 'review', evidence: near }
  if (animated === null && startGap(anime, owner) <= 1)
    return { verdict: 'review', evidence: `no genres, same year: ${label}` }
  return {
    verdict: 'foreign',
    reason: 'different-title',
    evidence: `${label} shares no name`,
  }
}
