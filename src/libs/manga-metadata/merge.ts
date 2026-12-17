import type {
  ChapterFact,
  ChapterInfoRow,
  GatheredMetadata,
  PublicationRow,
} from './types.js'
import { isYearLabel } from './year-label.js'

const earliest = (facts: readonly ChapterFact[]): ChapterFact | undefined =>
  facts
    .filter((fact) => fact.publishedAt !== undefined)
    .sort((a, b) => (a.publishedAt! < b.publishedAt! ? -1 : 1))[0]

/** Official releases first, then MangaUpdates (release dates), then MangaDex. */
const pickDate = (facts: readonly ChapterFact[]) =>
  earliest(facts.filter((fact) => fact.official)) ??
  earliest(facts.filter((fact) => fact.source === 'mangaupdates')) ??
  earliest(facts)

const first = <K extends 'title' | 'titleNative' | 'volume' | 'pageCount'>(
  facts: readonly ChapterFact[],
  key: K
): ChapterFact[K] | undefined => {
  const ranked = [
    ...facts.filter((fact) => fact.official && fact.source === 'mangadex'),
    ...facts.filter((fact) => fact.source === 'mangadex'),
    ...facts,
  ]
  return ranked.find((fact) => fact[key] !== undefined)?.[key]
}

/**
 * Folds every source's facts into one `manga_chapter_info` row per chapter
 * number.
 *
 * @remarks
 * Titles, volume and page count prefer an official MangaDex release, then any
 * MangaDex row, then MangaUpdates. The date prefers an official release, then
 * MangaUpdates (first release date), then the MangaDex upload date.
 */
export const mergeChapterFacts = (
  facts: readonly ChapterFact[]
): ChapterInfoRow[] => {
  const byNumber = new Map<string, ChapterFact[]>()
  for (const fact of facts) {
    const list = byNumber.get(fact.number) ?? []
    list.push(fact)
    byNumber.set(fact.number, list)
  }
  const rows = [...byNumber.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([number, group]): ChapterInfoRow => {
      const dated = pickDate(group)
      return {
        number,
        volume: first(group, 'volume') ?? null,
        title: first(group, 'title') ?? null,
        titleNative: first(group, 'titleNative') ?? null,
        publishedAt: dated?.publishedAt ?? null,
        publishedOfficial: dated?.official === true,
        publishedBy: dated?.publishedBy ?? null,
        pageCount: first(group, 'pageCount') ?? null,
        sources: [...new Set(group.map((fact) => fact.source))].sort(),
      }
    })
  return dropRegressingVolumes(rows)
}

/**
 * Volumes never go down as chapters go up: a volume below one already seen
 * on an earlier chapter is a mislabel (MangaPlus tags new chapters `1`) and
 * is dropped instead of stored.
 */
const dropRegressingVolumes = (rows: ChapterInfoRow[]): ChapterInfoRow[] => {
  let highest = 0
  return rows.map((row) => {
    if (row.volume === null) return row
    const volume = Number(row.volume)
    if (volume < highest) return { ...row, volume: null }
    highest = volume
    return row
  })
}

/** Latest released chapter (highest number with a date) from the merged rows. */
const latestReleased = (rows: readonly ChapterInfoRow[]) =>
  [...rows].reverse().find((row) => row.publishedAt !== null)

/**
 * Merges per-work facts. MangaUpdates wins over MangaBaka for every scalar it
 * reports; the latest chapter also considers the merged chapter rows.
 */
export const mergePublication = (
  gathered: GatheredMetadata,
  rows: readonly ChapterInfoRow[]
): PublicationRow | null => {
  if (gathered.publication.length === 0 && rows.length === 0) return null
  const rank = (source: string) => (source === 'mangaupdates' ? 0 : 1)
  const ordered = [...gathered.publication].sort(
    (a, b) => rank(a.source) - rank(b.source)
  )
  const pick = <K extends keyof (typeof ordered)[number]['facts']>(key: K) =>
    ordered.map(({ facts }) => facts[key]).find((value) => value !== undefined)
  const latest = latestReleased(rows)
  const highest = Number(rows.at(-1)?.number ?? 0)
  const claimed = pick('latestChapter')
  const reported =
    claimed && isYearLabel(claimed, highest) ? undefined : claimed
  const latestChapter =
    latest && (!reported || Number(latest.number) >= Number(reported))
      ? latest.number
      : (reported ?? null)
  const publishers = new Map(
    ordered.flatMap(({ facts }) =>
      facts.publishers.map(
        (p) => [`${p.type}\0${p.name.toLowerCase()}`, p] as const
      )
    )
  )
  return {
    latestChapter: latestChapter ?? null,
    latestChapterAt:
      latest && latest.number === latestChapter ? latest.publishedAt : null,
    finalVolume: pick('finalVolume') ?? null,
    totalChapters: pick('totalChapters') ?? null,
    licensed: pick('licensed') ?? null,
    scanlationCompleted: pick('scanlationCompleted') ?? null,
    animeStart: pick('animeStart') ?? null,
    animeEnd: pick('animeEnd') ?? null,
    publishers: [...publishers.values()],
    magazines: [...new Set(ordered.flatMap(({ facts }) => facts.magazines))],
    sources: [
      ...new Set([
        ...ordered.map(({ source }) => source),
        ...rows.flatMap((row) => row.sources),
      ]),
    ].sort(),
  }
}
