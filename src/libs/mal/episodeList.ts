import * as cheerio from 'cheerio'

/** Episodes per page of `/anime/{id}/_/episode` (`?offset=100`, `200`, …). */
export const MAL_EPISODES_PER_PAGE = 100

/**
 * Placeholder / generic titles that carry no information: empty, `Episode N`
 * and the generic fakes listed in S9a. One source for JS and SQL (`~*`,
 * applied to `btrim(title)`), so the preset, the writer and the parser agree.
 */
export const PLACEHOLDER_TITLE_PATTERN =
  '^(episode \\d+|complete movie|untitled|tba|ova|oad|#\\d+|act \\d+)?$'

const PLACEHOLDER_RE = new RegExp(PLACEHOLDER_TITLE_PATTERN, 'i')

/** True when the title is empty or has the placeholder shape. */
export const isPlaceholderTitle = (title: string | null | undefined): boolean =>
  PLACEHOLDER_RE.test((title ?? '').trim())

export interface MalEpisodeRow {
  number: number
  english: string | null
  romaji: string | null
  japanese: string | null
  /** ISO `YYYY-MM-DD`; `null` for `N/A` or a partial date. */
  aired: string | null
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
}

/** `Oct 24, 1998` → `1998-10-24`; anything partial or invalid → `null`. */
export const parseMalAiredDate = (text: string | null | undefined) => {
  const match = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})$/.exec(
    (text ?? '').trim()
  )
  if (!match) return null
  const month = MONTHS[match[1]!.toLowerCase()]
  const day = Number(match[2])
  const year = Number(match[3])
  if (!month || day < 1) return null
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCMonth() !== month - 1) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

const clean = (text: string | null | undefined): string | null => {
  const value = (text ?? '').replace(/\s+/g, ' ').trim()
  return value.length > 0 ? value : null
}

/** Number of episode rows in a page (decides whether to follow `?offset=`). */
export const countEpisodeRows = (html: string): number =>
  cheerio.load(html)('tr.episode-list-data').length

/**
 * Rows of one `/anime/{id}/_/episode` page. The anchor is MAL's primary
 * (English) title; the `span.di-ib` under it holds the romaji and, inside
 * `span.ml4`, the Japanese title in parentheses. Entities are decoded by
 * cheerio.
 */
export const parseEpisodeListPage = (
  html: string
): { rows: MalEpisodeRow[] } => {
  const $ = cheerio.load(html)
  const rows: MalEpisodeRow[] = []
  $('tr.episode-list-data').each((_, tr) => {
    const row = $(tr)
    const number = Number.parseInt(
      row.find('td.episode-number').first().attr('data-raw') ??
        row.find('td.episode-number').first().text(),
      10
    )
    if (!Number.isInteger(number) || number < 1) return

    const titleCell = row.find('td.episode-title').first()
    const names = titleCell
      .find('span.di-ib')
      .not('.icon-episode-type-bg')
      .first()
    const japaneseNode = names.find('span.ml4').first()
    let japanese = clean(japaneseNode.text().replace(/^\(|\)$/g, ''))
    let romaji = clean(names.clone().children().remove().end().text())
    // Live markup: no `span.ml4`, the line is `Romaji (日本語)` in one text node.
    if (!japanese && romaji) {
      const split = /^(.*?)\s*\(([^()]*)\)$/u.exec(romaji)
      if (split) {
        romaji = clean(split[1])
        japanese = clean(split[2])
      }
    }

    rows.push({
      number,
      english: clean(titleCell.find('a').first().text()),
      romaji,
      japanese,
      aired: parseMalAiredDate(row.find('td.episode-aired').first().text()),
    })
  })
  return { rows }
}

/**
 * Title preference: English > romaji > Japanese. Placeholder-shaped values
 * (MAL itself prints `Episode N` for untitled ones) are never a title.
 */
export const pickEpisodeTitle = (row: MalEpisodeRow): string | null =>
  [row.english, row.romaji, row.japanese].find(
    (candidate): candidate is string =>
      candidate !== null && !isPlaceholderTitle(candidate)
  ) ?? null
