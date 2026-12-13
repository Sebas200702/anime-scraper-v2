import { parseChapterNumber } from './chapter-number.js'
import { asRecord, asString } from './http.js'

export const MANGAFLIX_API = 'https://api.mangaflix.net/v1'
export const MANGAFLIX_ORIGIN = 'https://mangaflix.net'
export const OBJECT_ID = /^[0-9a-f]{24}$/

export const parseSearchHits = (body: unknown) => {
  const works = asRecord(asRecord(body)?.data)?.works
  return (Array.isArray(works) ? works : []).flatMap((work) => {
    const row = asRecord(work)
    const ref = asString(row?._id)
    const title = asString(row?.name)
    return ref === undefined || title === undefined ? [] : [{ ref, title }]
  })
}

export const parseChapters = (body: unknown) => {
  const chapters = asRecord(asRecord(body)?.data)?.chapters
  return (Array.isArray(chapters) ? chapters : []).flatMap((entry) => {
    const row = asRecord(entry)
    const id = asString(row?._id)
    const number = parseChapterNumber(String(row?.number ?? ''))
    const status = asString(row?.pages_integrity_status)
    if (id === undefined || number === undefined) return []
    if (status !== undefined && status !== 'full') return []
    const pages = row?.number_of_pages
    const title = asString(row?.name)
    return [
      {
        id,
        number,
        ...(title === undefined ? {} : { title }),
        ...(typeof pages === 'number' && pages > 0 ? { pageCount: pages } : {}),
      },
    ]
  })
}

export const parseImages = (body: unknown): string[] => {
  const images = asRecord(asRecord(body)?.data)?.images
  return (Array.isArray(images) ? images : [])
    .flatMap((image) => {
      const row = asRecord(image)
      const url = asString(row?.default_url)
      const order = typeof row?.order === 'number' ? row.order : 0
      return url?.startsWith('https://') ? [{ url, order }] : []
    })
    .sort((a, b) => a.order - b.order)
    .map(({ url }) => url)
}
