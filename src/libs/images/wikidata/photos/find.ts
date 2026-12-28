/** Wikidata then Commons, in batches, one request at a time. */
import { chunk } from '../../../../utils/chunk.js'
import type { SparqlClient } from '../client.js'
import { toCommonsUrl } from '../sparql.js'
import { type Credit, type FileInfo, type Reason, judge } from './judge.js'
import { type Candidate, parsePhotos, photoQuery } from './query.js'

/** One Commons API call with these form fields. */
export type CommonsPost = (params: Record<string, string>) => Promise<unknown>

export interface Subject {
  id: number
  name: string
  /** Its Wikidata item, or our key for `by`. */
  item: string
}

export interface Photo extends Credit {
  id: number
  name: string
  src: string
}

const ITEMS = 200
const TITLES = 50

interface Pages {
  query?: {
    normalized?: { from: string; to: string }[]
    pages?: { title: string; imageinfo?: FileInfo[] }[]
  }
}

const fileInfos = async (files: string[], post: CommonsPost) => {
  const out = new Map<string, FileInfo>()
  for (const part of chunk(files, TITLES)) {
    const { query } = (await post({
      action: 'query',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      titles: part.map((f) => `File:${f}`).join('|'),
    })) as Pages
    if (!query?.pages) throw new Error('Commons answered without pages')
    const asked = new Map(query.normalized?.map((n) => [n.to, n.from]))
    for (const page of query.pages) {
      const info = page.imageinfo?.[0]
      const title = asked.get(page.title) ?? page.title
      if (info) out.set(title.replace(/^File:/, ''), info)
    }
  }
  return out
}

export const findPhotos = async (
  subjects: Subject[],
  {
    sparql,
    post,
    by = null,
  }: {
    sparql: Pick<SparqlClient, 'query'>
    post: CommonsPost
    by?: string | null
  },
  deadline = Number.POSITIVE_INFINITY
) => {
  const photos: Photo[] = []
  const skipped: Partial<Record<Reason | 'no picture', number>> = {}
  const asked: number[] = []
  for (const part of chunk(subjects, ITEMS)) {
    if (Date.now() >= deadline) break
    const json = await sparql.query(
      photoQuery(by, [...new Set(part.map((s) => s.item))])
    )
    const found = parsePhotos(json)
    const infos = await fileInfos(
      [...new Set([...found.values()].flatMap((c) => c.files))],
      post
    )
    for (const { id, name, item } of part) {
      asked.push(id)
      const candidate: Candidate | undefined = found.get(item)
      let reason: Reason | 'no picture' = 'no picture'
      for (const file of candidate?.files ?? []) {
        const info = infos.get(file)
        const src = toCommonsUrl(
          `http://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}`
        )
        const verdict = info
          ? judge(file, info, candidate as Candidate)
          : { skipped: 'no picture' as const }
        if ('skipped' in verdict) reason = verdict.skipped
        else if (!src) reason = 'format'
        else {
          photos.push({ id, name, src, ...verdict })
          reason = 'no picture'
          break
        }
      }
      if (photos.at(-1)?.id !== id) skipped[reason] = (skipped[reason] ?? 0) + 1
    }
  }
  return { photos, skipped, asked }
}
