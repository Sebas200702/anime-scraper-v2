import { asRecord, asString } from './http.js'

export const SYOSETU_API = 'https://api.syosetu.com/novelapi/api/'
export const SYOSETU_READER = 'https://ncode.syosetu.com'
export const SYOSETU_NCODE = /^n\d{4}[a-z]{1,2}$/i
export const SYOSETU_SERIES_REF = /^(n\d{4}[a-z]{1,2}):(\d+)$/i
export const SYOSETU_CHAPTER_REF = /^(n\d{4}[a-z]{1,2}):(\d+)$/i
export const MAX_SYOSETU_CHAPTERS = 2000

export interface SyosetuSearchHit {
  readonly ref: string
  readonly title: string
  readonly year?: number
}

const decodeHtmlEntities = (value: string): string =>
  value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })

/** Syosetu API returns `[ { allcount }, ...novels ]`. */
export const parseSyosetuSearchHits = (body: unknown): SyosetuSearchHit[] => {
  if (!Array.isArray(body) || body.length < 2) return []
  const hits: SyosetuSearchHit[] = []
  for (const entry of body.slice(1)) {
    const row = asRecord(entry)
    const ncode = asString(row?.ncode)?.trim()
    const title = asString(row?.title)?.trim()
    const count = row?.general_all_no
    if (ncode === undefined || title === undefined || title === '') continue
    if (!SYOSETU_NCODE.test(ncode)) continue
    if (typeof count !== 'number' || !Number.isFinite(count) || count < 1) {
      continue
    }
    const capped = Math.min(Math.floor(count), MAX_SYOSETU_CHAPTERS)
    const firstup = asString(row?.general_firstup)
    const yearMatch = firstup !== undefined ? /^(\d{4})/.exec(firstup) : null
    const year =
      yearMatch?.[1] !== undefined ? Number.parseInt(yearMatch[1], 10) : undefined
    hits.push({
      ref: `${ncode.toLowerCase()}:${capped}`,
      title,
      ...(year !== undefined && Number.isFinite(year) ? { year } : {}),
    })
  }
  return hits
}

export const parseSyosetuText = (html: string): string[] => {
  const startMatch =
    /<div[^>]*class="(?:[^"]*\s)?p-novel__body(?:\s[^"]*)?"[^>]*>/i.exec(html) ??
    /<div[^>]*id="novel_honbun"[^>]*>/i.exec(html) ??
    /<div[^>]*class="(?:[^"]*\s)?js-novel-text(?:\s[^"]*)?"[^>]*>/i.exec(html)
  if (startMatch === null || startMatch.index === undefined) return []
  const slice = html.slice(startMatch.index + startMatch[0].length)
  const endIdx = slice.search(
    /<div[^>]*class="(?:[^"]*\s)?(?:p-novel__text--afterword|p-novel__pager|c-pager)(?:\s[^"]*)?"|<div[^>]*id="(?:novel_a|novel_p)"/i
  )
  const scope = (endIdx >= 0 ? slice.slice(0, endIdx) : slice)
    .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '')
    .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')

  const paragraphs: string[] = []
  const byLine = [...scope.matchAll(/<p[^>]*\bid="L\d+"[^>]*>([\s\S]*?)<\/p>/gi)]
  const matches =
    byLine.length > 0
      ? byLine
      : [...scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]

  for (const match of matches) {
    const raw = match[1] ?? ''
    const text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ''))
      .replace(/\s+/g, ' ')
      .trim()
    if (text.length === 0) continue
    paragraphs.push(text)
  }
  return paragraphs
}
