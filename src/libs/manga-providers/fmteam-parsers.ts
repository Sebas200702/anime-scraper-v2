import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const FMTEAM_API = 'https://fmteam.fr/api'
export const FMTEAM_ORIGIN = 'https://fmteam.fr'
export const COMIC_SLUG = /^[a-z0-9][a-z0-9_-]*$/i
export const CHAPTER_URL_PATH = /^\/read\/[a-z0-9_-]+\/[a-z-]+\/ch\/[0-9.]+$/i

export interface FmTeamCatalogEntry {
  readonly ref: string
  readonly title: string
}

export interface FmTeamChapterEntry {
  readonly language: string
  readonly number: string
  readonly ref: string
  readonly title?: string
}

const CHAPTER_NUMBER_IN_URL = /\/ch\/([0-9]+(?:\.[0-9]+)?)$/i

export const parseFmTeamCatalog = (body: unknown): FmTeamCatalogEntry[] => {
  const comics = asRecord(body)?.comics
  if (!Array.isArray(comics)) return []
  return comics.flatMap((entry) => {
    const row = asRecord(entry)
    const slug = asString(row?.slug)
    const title = asString(row?.title)
    if (slug === undefined || title === undefined || !COMIC_SLUG.test(slug)) {
      return []
    }
    return [{ ref: slug, title: title.trim() }]
  })
}

export const parseFmTeamChapters = (body: unknown): FmTeamChapterEntry[] => {
  const chapters = asRecord(asRecord(body)?.comic)?.chapters
  if (!Array.isArray(chapters)) return []
  const seen = new Set<string>()
  return chapters.flatMap((entry) => {
    const row = asRecord(entry)
    const url = asString(row?.url)
    if (url === undefined || !CHAPTER_URL_PATH.test(url) || seen.has(url)) {
      return []
    }
    const language = asString(row?.language)?.toLowerCase() ?? 'fr'
    const rawNum =
      typeof row?.number === 'number'
        ? String(row.number)
        : (asString(row?.number) ?? CHAPTER_NUMBER_IN_URL.exec(url)?.[1])
    const number = rawNum === undefined ? undefined : parseChapterNumber(rawNum)
    if (number === undefined) return []
    const title = asString(row?.title)
    seen.add(url)
    return [
      {
        language,
        number,
        ref: url,
        ...(title !== undefined ? { title } : {}),
      },
    ]
  })
}

export const parseFmTeamPages = (body: unknown): string[] => {
  const pages = asRecord(asRecord(body)?.chapter)?.pages
  if (!Array.isArray(pages)) return []
  return pages.flatMap((url) =>
    typeof url === 'string' && /^https?:\/\//i.test(url) ? [url] : []
  )
}
