import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const MANGALIB_API = 'https://api.cdnlibs.org/api'
export const MANGALIB_SITE = 'https://mangalib.me/'
/** Verified live (200 image/jpeg with Referer: https://mangalib.me/). */
export const MANGALIB_IMAGE_CDN = 'https://img3.cdnlibs.org'
export const SLUG_URL = /^\d+--[a-z0-9-]+$/i
export const CHAPTER_REF = /^(\d+--[a-z0-9-]+)\|([^|]+)\|([^|]+)\|(\d*)$/i

export interface MangaLibSearchHit {
  readonly ref: string
  readonly title: string
  readonly year?: number | null
}

export interface MangaLibChapterEntry {
  readonly number: string
  readonly ref: string
  readonly title?: string
  readonly groupName?: string
}

const parseYear = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isInteger(value) && value > 1900) {
    return value
  }
  if (typeof value === 'string') {
    const match = /^(\d{4})/.exec(value.trim())
    if (match) return Number(match[1])
  }
  return null
}

/** Emits one candidate per title alias (`name`, `eng_name`, `rus_name`). */
export const parseMangaLibSearchHits = (body: unknown): MangaLibSearchHit[] => {
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) return []
  return data.flatMap((entry) => {
    const row = asRecord(entry)
    const slugUrl = asString(row?.slug_url)
    if (slugUrl === undefined || !SLUG_URL.test(slugUrl)) return []
    const year = parseYear(row?.releaseDate)
    const titles = [
      asString(row?.name),
      asString(row?.eng_name),
      asString(row?.rus_name),
    ].filter((value): value is string => value !== undefined)
    const seen = new Set<string>()
    return titles.flatMap((title) => {
      if (seen.has(title)) return []
      seen.add(title)
      return [{ ref: slugUrl, title, ...(year !== null ? { year } : {}) }]
    })
  })
}

export const parseMangaLibChapters = (
  body: unknown,
  slugUrl: string
): MangaLibChapterEntry[] => {
  if (!SLUG_URL.test(slugUrl)) return []
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) return []
  const seen = new Set<string>()
  const entries: MangaLibChapterEntry[] = []

  for (const entry of data) {
    const row = asRecord(entry)
    const rawNumber =
      asString(row?.number) ??
      (typeof row?.number === 'number' ? String(row.number) : undefined)
    const rawVolume =
      asString(row?.volume) ??
      (typeof row?.volume === 'number' ? String(row.volume) : '1')
    const number = rawNumber === undefined ? undefined : parseChapterNumber(rawNumber)
    if (rawNumber === undefined || number === undefined || seen.has(number)) {
      continue
    }
    const branches = Array.isArray(row?.branches) ? row.branches : []
    const branch = asRecord(branches[0])
    const branchId =
      typeof branch?.branch_id === 'number' && Number.isInteger(branch.branch_id)
        ? String(branch.branch_id)
        : ''
    const teams = Array.isArray(branch?.teams) ? branch.teams : []
    const groupName = asString(asRecord(teams[0])?.name)
    const title = asString(row?.name)
    seen.add(number)
    entries.push({
      number,
      ref: `${slugUrl}|${rawVolume}|${rawNumber}|${branchId}`,
      ...(title !== undefined ? { title } : {}),
      ...(groupName !== undefined ? { groupName } : {}),
    })
  }

  return entries
}

export const parseMangaLibChapterRef = (
  ref: string
): {
  slugUrl: string
  volume: string
  number: string
  branchId: string
} | null => {
  const match = CHAPTER_REF.exec(ref)
  if (match === null) return null
  const [, slugUrl, volume, number, branchId] = match
  if (
    slugUrl === undefined ||
    volume === undefined ||
    number === undefined ||
    branchId === undefined
  ) {
    return null
  }
  return { slugUrl, volume, number, branchId }
}

export const parseMangaLibPages = (
  body: unknown,
  cdnOrigin: string = MANGALIB_IMAGE_CDN
): string[] => {
  const pages = asRecord(asRecord(body)?.data)?.pages
  if (!Array.isArray(pages)) return []
  const origin = cdnOrigin.replace(/\/+$/, '')
  return pages
    .flatMap((entry) => {
      const row = asRecord(entry)
      const rawUrl = asString(row?.url)
      const slug = typeof row?.slug === 'number' ? row.slug : 0
      if (rawUrl === undefined) return []
      const url = /^https?:\/\//i.test(rawUrl)
        ? rawUrl
        : `${origin}/${rawUrl.replace(/^\/+/, '')}`
      return [{ url, slug }]
    })
    .sort((a, b) => a.slug - b.slug)
    .map(({ url }) => url)
}
