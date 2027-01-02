import { decodeHtmlEntities } from '../video-providers/spanish-slug-match.js'

export const KAKUYOMU_ORIGIN = 'https://kakuyomu.jp'
export const KAKUYOMU_WORK_ID = /^\d+$/
export const KAKUYOMU_EPISODE_REF = /^(\d+):(\d+)$/

export interface KakuyomuSearchHit {
  readonly ref: string
  readonly title: string
}

export interface KakuyomuChapterEntry {
  readonly ref: string
  readonly number: string
  readonly title?: string
}

const ANY_TAG = /<[^>]+>/g

const cleanText = (value: string): string =>
  decodeHtmlEntities(value.replace(ANY_TAG, ''))
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export const parseKakuyomuSearchHits = (html: string): KakuyomuSearchHit[] => {
  const hits: KakuyomuSearchHit[] = []
  const seen = new Set<string>()
  const re =
    /<a[^>]+href="\/works\/(\d+)"[^>]*>([\s\S]{1,400}?)<\/a>/gi
  for (const match of html.matchAll(re)) {
    const id = match[1]
    const raw = match[2] ?? ''
    if (id === undefined || seen.has(id)) continue
    const title = cleanText(raw)
    if (title === '' || title.length < 2) continue
    // Skip links that only wrap "目次" or numeric stats
    if (/^(?:\d+[件話]?|目次|続きを読む|詳細)$/.test(title)) continue
    seen.add(id)
    hits.push({ ref: id, title })
  }
  return hits
}

export const parseKakuyomuChapters = (
  html: string,
  workId: string
): KakuyomuChapterEntry[] => {
  if (!KAKUYOMU_WORK_ID.test(workId)) return []
  const chapters: KakuyomuChapterEntry[] = []
  const seen = new Set<string>()
  const re = new RegExp(
    `<a[^>]+href="\\/works\\/${workId}\\/episodes\\/(\\d+)"[^>]*>([\\s\\S]{1,400}?)<\\/a>`,
    'gi'
  )
  let seq = 0
  for (const match of html.matchAll(re)) {
    const episodeId = match[1]
    if (episodeId === undefined) continue
    const ref = `${workId}:${episodeId}`
    if (!KAKUYOMU_EPISODE_REF.test(ref) || seen.has(ref)) continue
    seen.add(ref)
    seq += 1
    const rawTitle = cleanText(match[2] ?? '')
    chapters.push({
      ref,
      number: String(seq),
      ...(rawTitle !== '' ? { title: rawTitle } : {}),
    })
  }
  return chapters
}

export const parseKakuyomuText = (html: string): string[] => {
  const paragraphs: string[] = []
  const re = /<p\b[^>]*\bid="p\d+"[^>]*>([\s\S]*?)<\/p>/gi
  for (const match of html.matchAll(re)) {
    // Strip furigana (<rt>/<rp>) so reading text is clean prose.
    const inner = (match[1] ?? '')
      .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '')
      .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '')
    const text = cleanText(inner)
    if (text !== '') paragraphs.push(text)
  }
  return paragraphs
}
