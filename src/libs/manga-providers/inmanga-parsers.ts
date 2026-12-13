import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'
import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const INMANGA_ORIGIN = 'https://inmanga.com'
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
export const SERIES_REF = new RegExp(`^${UUID}$`, 'i')
/** `<mangaId>:<chapterId>`, lowercased: both feed the CDN path. */
export const CHAPTER_REF = new RegExp(`^(${UUID}):(${UUID})$`)

const HIT = new RegExp(
  `<a href="/ver/manga/[^"/]+/(${UUID})"[^>]*>[\\s\\S]*?<h4 class="m0 list-group-item ellipsed-text">(?:<em[^>]*></em>)?\\s*([^<]*)</h4>`,
  'gi'
)
const PAGE_IMAGE = new RegExp(
  `<img[^>]*\\bid="(${UUID})"[^>]*data-pagenumber="(\\d+)"`,
  'gi'
)

export const parseSearchHits = (html: string) =>
  [...html.matchAll(HIT)].flatMap(([, id, title]) =>
    id === undefined || title === undefined
      ? []
      : [{ ref: id.toLowerCase(), title: decodeHtmlEntities(title).trim() }]
  )

/** `chapter/getall` answers `{data: "<json string>"}` with a `result` array. */
export const parseChapterList = (body: unknown) => {
  const data = asString(asRecord(body)?.data)
  if (data === undefined) return []
  const result = asRecord(JSON.parse(data))?.result
  return (Array.isArray(result) ? result : []).flatMap((entry) => {
    const row = asRecord(entry)
    const id = asString(row?.Identification)
    const label =
      asString(row?.FriendlyChapterNumber) ??
      (typeof row?.Number === 'number' ? String(row.Number) : undefined)
    const number = label === undefined ? undefined : parseChapterNumber(label)
    if (id === undefined || number === undefined) return []
    const pages = row?.PagesCount
    return [
      {
        id: id.toLowerCase(),
        number,
        ...(typeof pages === 'number' && pages > 0 ? { pageCount: pages } : {}),
      },
    ]
  })
}

export const parsePageIds = (html: string): string[] => {
  const byNumber = new Map<number, string>()
  for (const [, id, page] of html.matchAll(PAGE_IMAGE)) {
    if (id !== undefined && page !== undefined) {
      byNumber.set(Number(page), id.toLowerCase())
    }
  }
  return [...byNumber.entries()].sort((a, b) => a[0] - b[0]).map(([, id]) => id)
}
