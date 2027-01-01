import { type ListedVolume, splitSeries } from './lists.js'

/** What the catalog knows of a work, to judge a list against. */
export interface KnownWork {
  /** Whole chapters with the volume another source reports. */
  readonly reported: ReadonlyMap<number, number>
  /** MyAnimeList totals of a finished work. */
  readonly volumes: number | null
  readonly chapters: number | null
  /** Newest chapter of a work that is still running. */
  readonly latest: number | null
  /** Another work of the catalog shares the article. */
  readonly isShared: boolean
}

/** Reported chapters needed before their agreement means something. */
const MIN_OVERLAP = 5
/** Chapters past the MyAnimeList total: sources count extras apart. */
const MAX_EXCESS = 1.15
/** Same, in an article of several works: chapter 1 is in volume 1 in all. */
const MIN_SHARED_VOLUMES = 3
/** Same volume. Sources place the odd chapter in the next volume. */
const MIN_EXACT = 0.75
/** Same volume or the one beside it: a different numbering drifts further. */
const MIN_NEAR = 0.9
/** Limits between volumes where the next chapter follows the last one. */
const MIN_CONTIGUOUS = 0.9

/** A longer jump is a number of the title (`Year 3000`), not a chapter. */
const MAX_JUMP = 100
/** Chapters that may not fit before the list counts as misread. */
const MAX_DROPPED = 0.1

/**
 * Volume of each chapter, or `undefined` when the list contradicts itself: a
 * list that reads well runs from each volume into the next with no holes.
 * Extras that count again from 1 inside a volume are left out.
 */
const toMap = (
  series: readonly ListedVolume[]
): Map<number, number> | undefined => {
  const listed = series.filter(({ chapters }) => chapters.length > 0)
  if (listed.length === 0 || listed.length < series.length * 0.5) return
  const volumes = new Map<number, number>()
  let highest: number | undefined
  let contiguous = 0
  let dropped = 0
  for (const { volume, chapters } of listed) {
    let last = highest
    const own = chapters.filter((chapter) => {
      const fits =
        last === undefined || (chapter > last && chapter - last <= MAX_JUMP)
      if (fits) last = chapter
      return fits
    })
    dropped += chapters.length - own.length
    if (own.length === 0) continue
    for (const chapter of own) volumes.set(chapter, volume)
    if (highest === undefined || Math.min(...own) === highest + 1) contiguous++
    highest = Math.max(...own)
  }
  if (contiguous / listed.length < MIN_CONTIGUOUS) return
  return dropped / (volumes.size + dropped) > MAX_DROPPED ? undefined : volumes
}

const agreement = (
  volumes: ReadonlyMap<number, number>,
  reported: ReadonlyMap<number, number>
) => {
  const gaps = [...reported].flatMap(([chapter, volume]) => {
    const listed = volumes.get(chapter)
    return listed === undefined ? [] : [Math.abs(listed - volume)]
  })
  const share = (limit: number) =>
    gaps.filter((gap) => gap <= limit).length / (gaps.length || 1)
  const seen = new Set(
    [...reported].flatMap(([chapter, volume]) =>
      volumes.get(chapter) === volume ? [volume] : []
    )
  )
  return {
    overlap: gaps.length,
    exact: share(0),
    near: share(1),
    volumes: seen.size,
  }
}

/** The list of a running work ends a few volumes before its last chapter. */
const isUpToDate = (
  volumes: ReadonlyMap<number, number>,
  latest: number | null
) => {
  const last = Math.max(...volumes.keys())
  return latest !== null && last <= latest + 3 && last >= latest * 0.6
}

/** How many of the MyAnimeList totals the list matches. */
const matchedTotals = (
  series: readonly ListedVolume[],
  volumes: ReadonlyMap<number, number>,
  known: KnownWork
) =>
  Number(known.volumes === series.at(-1)?.volume) +
  Number(known.chapters === Math.max(...volumes.keys()))

/**
 * The list of this work among the ones of its article, or `undefined`.
 *
 * @remarks
 * Numbering is the risk (Berserk counts its first volumes apart), so a list
 * counts only when it agrees with the volumes other sources report. The first
 * list of an article about one work also counts when both MyAnimeList totals
 * match, or one of them if no source reports enough volumes to compare. A
 * running work has no totals: its list must end near the newest chapter.
 */
export const acceptList = (
  listed: readonly ListedVolume[],
  known: KnownWork
): Map<number, number> | undefined => {
  let best: { volumes: Map<number, number>; overlap: number } | undefined
  for (const [i, series] of splitSeries(listed).entries()) {
    const volumes = toMap(series)
    if (!volumes) continue
    const last = series.at(-1)?.volume ?? 0
    // Longer than the finished work: another one, or numbered by scene.
    if (known.volumes && last > known.volumes + 1) continue
    const lastChapter = Math.max(...volumes.keys())
    if (known.chapters && lastChapter > known.chapters * MAX_EXCESS + 3)
      continue
    const agreed = agreement(volumes, known.reported)
    const { overlap, exact, near } = agreed
    const agrees =
      overlap >= MIN_OVERLAP &&
      exact >= MIN_EXACT &&
      near >= MIN_NEAR &&
      (!known.isShared || agreed.volumes >= MIN_SHARED_VOLUMES)
    const isOwn = i === 0 && !known.isShared
    const totals = isOwn ? matchedTotals(series, volumes, known) : 0
    const isBacked =
      totals === 2 ||
      ((totals === 1 || (isOwn && isUpToDate(volumes, known.latest))) &&
        overlap < MIN_OVERLAP &&
        (!overlap || near === 1))
    if ((agrees || isBacked) && (!best || overlap > best.overlap))
      best = { volumes, overlap }
  }
  return best?.volumes
}
