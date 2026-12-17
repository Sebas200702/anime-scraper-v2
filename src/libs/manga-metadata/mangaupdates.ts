import { chapterNumbersOf } from './chapter-label.js'
import {
  asArray,
  asDay,
  asPositiveInt,
  asRecord,
  asText,
  asVolume,
} from './json.js'
import type { ChapterFact, GetJson, PublicationFacts } from './types.js'

export const MANGAUPDATES_BASE = 'https://api.mangaupdates.com/v1'
const RELEASES_PER_PAGE = 100
/** 30 pages × 100 = 3,000 releases: enough for the longest weekly series. */
export const MAX_RELEASE_PAGES = 30

/** Official English publishers seen as MangaUpdates release groups. */
const KNOWN_OFFICIAL = new Set(
  [
    'MANGA Plus',
    'Viz',
    'Shonen Jump',
    'Kodansha',
    'K MANGA',
    'Yen Press',
    'Seven Seas',
    'Webtoon',
    'Square Enix Manga',
    'Comikey',
    'Azuki',
    'INKR',
    'Tapas',
    'Tappytoon',
    'Lezhin',
  ].map((name) => name.toLowerCase())
)

export interface MangaUpdatesSeries {
  readonly facts: PublicationFacts
  /** Current id: merged series answer with the surviving one. */
  readonly id?: number
  /** Lowercased English publisher names: their releases are official. */
  readonly officialGroups: ReadonlySet<string>
}

export const parseSeries = (body: unknown): MangaUpdatesSeries | undefined => {
  const series = asRecord(body)
  if (!series || series.series_id === undefined) return undefined
  const publishers = asArray(series.publishers).flatMap((raw) => {
    const entry = asRecord(raw)
    const name = asText(entry?.publisher_name)
    return name ? [{ name, type: asText(entry?.type) ?? 'Other' }] : []
  })
  const magazines = asArray(series.publications).flatMap((raw) => {
    const name = asText(asRecord(raw)?.publication_name)
    return name ? [name] : []
  })
  const anime = asRecord(series.anime)
  const animeStart = asText(anime?.start)
  const animeEnd = asText(anime?.end)
  const latest = chapterNumbersOf(series.latest_chapter).at(-1)
  const id = asPositiveInt(series.series_id)
  return {
    ...(id ? { id } : {}),
    facts: {
      ...(latest && latest !== '0' ? { latestChapter: latest } : {}),
      ...(typeof series.licensed === 'boolean'
        ? { licensed: series.licensed }
        : {}),
      ...(typeof series.completed === 'boolean'
        ? { scanlationCompleted: series.completed }
        : {}),
      ...(animeStart ? { animeStart } : {}),
      ...(animeEnd ? { animeEnd } : {}),
      publishers,
      magazines: [...new Set(magazines)],
    },
    officialGroups: new Set(
      publishers
        .filter(({ type }) => type === 'English')
        .map(({ name }) => name.toLowerCase())
    ),
  }
}

const isOfficial = (group: string, official: ReadonlySet<string>) => {
  const name = group.toLowerCase()
  return official.has(name) || KNOWN_OFFICIAL.has(name)
}

/**
 * Whether a release belongs to the series. For a series missing from its
 * search index MangaUpdates answers with the releases of the whole site.
 */
const isOwn = (raw: unknown, id: number | undefined): boolean => {
  const series = asRecord(asRecord(asRecord(raw)?.metadata)?.series)
  return (
    id === undefined ||
    series?.series_id === undefined ||
    Number(series.series_id) === id
  )
}

/** One release page: one fact per chapter number the release covers. */
export const parseReleases = (
  body: unknown,
  officialGroups: ReadonlySet<string>,
  id?: number
): { total: number; facts: ChapterFact[]; foreign: boolean } => {
  const page = asRecord(body)
  const total = typeof page?.total_hits === 'number' ? page.total_hits : 0
  const results = asArray(page?.results)
  const own = results.filter((raw) => isOwn(raw, id))
  const facts = own.flatMap((raw) => {
    const record = asRecord(asRecord(raw)?.record)
    const publishedAt = asDay(record?.release_date)
    if (!record || !publishedAt) return []
    const groups = asArray(record.groups).flatMap((g) => {
      const name = asText(asRecord(g)?.name)
      return name ? [name] : []
    })
    const officialGroup = groups.find((g) => isOfficial(g, officialGroups))
    const volume = asVolume(record.volume)
    return chapterNumbersOf(record.chapter).map(
      (number): ChapterFact => ({
        number,
        source: 'mangaupdates',
        publishedAt,
        official: officialGroup !== undefined,
        ...(volume ? { volume } : {}),
        ...((officialGroup ?? groups[0])
          ? { publishedBy: officialGroup ?? groups[0] }
          : {}),
      })
    )
  })
  return { total, facts, foreign: results.length > 0 && own.length === 0 }
}

export const fetchSeries = async (getJson: GetJson, id: number) =>
  parseSeries(await getJson(`${MANGAUPDATES_BASE}/series/${id}`))

export const fetchReleases = async (
  getJson: GetJson,
  id: number,
  officialGroups: ReadonlySet<string>
): Promise<{ facts: ChapterFact[]; foreign: boolean }> => {
  const facts: ChapterFact[] = []
  for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
    const body = await getJson(`${MANGAUPDATES_BASE}/releases/search`, {
      method: 'POST',
      body: {
        search: String(id),
        search_type: 'series',
        perpage: RELEASES_PER_PAGE,
        page,
        include_metadata: true,
      },
    })
    const result = parseReleases(body, officialGroups, id)
    if (result.foreign) return { facts, foreign: page === 1 }
    facts.push(...result.facts)
    if (page * RELEASES_PER_PAGE >= result.total) break
  }
  return { facts, foreign: false }
}
