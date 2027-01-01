import type { SparqlClient } from '../images/wikidata/client.js'
import { type KnownWork, acceptList } from './accept.js'
import { parseVolumes } from './lists.js'
import { type Pages, findArticles, linkedLists, listTitles } from './pages.js'

/** Tag in `sources` of the chapters whose volume comes from a list. */
export const WIKIPEDIA = 'wikipedia'

export interface WikiVolumesStore {
  load(
    ids: readonly number[]
  ): Promise<Map<number, Omit<KnownWork, 'isShared'>>>
  /** Returns the chapters written. */
  save(mangaId: number, volumes: ReadonlyMap<number, number>): Promise<number>
}

/** Pages of a work, the lists they include right where they are included. */
const textsOf = (pages: Pages, article: string): string[] => {
  const seen = new Set<string>()
  const visit = (title: string): string[] => {
    const name = pages.resolve(title)
    const text = pages.get(name)
    if (!text || seen.has(name)) return []
    seen.add(name)
    return [text, ...linkedLists(text).flatMap(visit)]
  }
  const lists = listTitles(article).flatMap(visit)
  return lists.length > 0 ? lists : visit(article)
}

/** Volumes of the chapters of these works, from the lists of Wikipedia. */
export const runWikiVolumes = async (
  ids: readonly number[],
  deps: {
    client: Pick<SparqlClient, 'query'>
    pages: Pages
    store: WikiVolumesStore
  }
): Promise<{ works: number; listed: number; filled: number }> => {
  const { client, pages, store } = deps
  const articles = await findArticles(client, ids)
  const works = [...articles]
  await pages.load(works.flatMap(([, { title }]) => listTitles(title)))
  // The article is the long page: read only when nothing else lists them.
  const hasList = (article: string) =>
    listTitles(article).some((list) => pages.get(list) !== undefined)
  await pages.load(
    works.flatMap(([, { title }]) => (hasList(title) ? [] : [title]))
  )
  for (let depth = 0; depth < 2; depth++)
    await pages.load(
      works.flatMap(([, { title }]) =>
        textsOf(pages, title).flatMap(linkedLists)
      )
    )
  const known = await store.load(works.map(([id]) => id))
  const report = { works: works.length, listed: 0, filled: 0 }
  for (const [id, { title, isShared }] of works) {
    const work = known.get(id)
    if (!work) continue
    const listed = textsOf(pages, title).flatMap(parseVolumes)
    const volumes = acceptList(listed, { ...work, isShared })
    if (!volumes) continue
    report.listed++
    report.filled += await store.save(id, volumes)
  }
  return report
}
