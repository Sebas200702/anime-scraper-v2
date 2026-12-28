/** Wikidata then Commons, in batches, one request at a time. */
import { chunk } from '../../../../utils/chunk.js'
import type { SparqlClient } from '../client.js'
import { DeferredError } from '../deferred.js'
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
    redirects?: { from: string; to: string }[]
    pages?: { title: string; imageinfo?: FileInfo[] }[]
  }
}

/** The Commons file a stored picture URL points at. */
export const fileOfSrc = (src: string): string | null => {
  const found = /\/wiki\/Special:FilePath\/([^?#]+)/.exec(src)?.[1]
  try {
    return found ? decodeURIComponent(found) : null
  } catch {
    return null
  }
}

/** By file name asked for; a file that is gone has no entry. */
export const fileInfos = async (files: string[], post: CommonsPost) => {
  const out = new Map<string, FileInfo>()
  for (const part of chunk(files, TITLES)) {
    const { query } = (await post({
      action: 'query',
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      // A renamed file is still served at its old URL.
      redirects: '1',
      titles: part.map((f) => `File:${f}`).join('|'),
    })) as Pages
    if (!query?.pages) throw new Error('Commons answered without pages')
    const to = (moves?: { from: string; to: string }[]) =>
      new Map(moves?.map((m) => [m.from, m.to]))
    const normalized = to(query.normalized)
    const redirected = to(query.redirects)
    const pages = new Map(query.pages.map((p) => [p.title, p.imageinfo?.[0]]))
    for (const file of part) {
      const title = normalized.get(`File:${file}`) ?? `File:${file}`
      const info = pages.get(redirected.get(title) ?? title)
      if (info) out.set(file, info)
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
    let found: Map<string, Candidate>
    let infos: Map<string, FileInfo>
    try {
      const json = await sparql.query(
        photoQuery(by, [...new Set(part.map((s) => s.item))])
      )
      found = parsePhotos(json)
      infos = await fileInfos(
        [...new Set([...found.values()].flatMap((c) => c.files))],
        post
      )
    } catch (error) {
      // What was found so far is kept; the rest is not marked as asked.
      if (error instanceof DeferredError) break
      throw error
    }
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
