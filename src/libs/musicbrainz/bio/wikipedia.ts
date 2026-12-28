/**
 * English Wikipedia introductions of Wikidata items, through the Wikimedia
 * API in batches. Never a search by name: only the item's own article.
 */

import { chunk } from '../../../utils/chunk.js'

/** One call to an API, already paced. */
export type ApiGet = (url: string) => Promise<unknown>

const ITEMS = 50
const PAGES = 20

const url = (host: string, params: Record<string, string>) =>
  `https://${host}/w/api.php?${new URLSearchParams({ ...params, format: 'json', formatversion: '2', maxlag: '5' })}`

interface Entities {
  entities?: Record<string, { sitelinks?: { enwiki?: { title: string } } }>
}

interface Pages {
  query?: {
    pages?: {
      title: string
      extract?: string
      pageprops?: { disambiguation?: string }
    }[]
  }
}

export interface Article {
  title: string
  url: string
  intro: string
}

export async function* articles(
  items: string[],
  get: ApiGet
): AsyncGenerator<[string, Article | null][]> {
  for (const batch of chunk(items, ITEMS)) {
    const { entities } = (await get(
      url('www.wikidata.org', {
        action: 'wbgetentities',
        ids: batch.join('|'),
        props: 'sitelinks',
        sitefilter: 'enwiki',
      })
    )) as Entities
    if (!entities) throw new Error('Wikidata answered without entities')
    const titles = new Map<string, string>()
    for (const [item, e] of Object.entries(entities))
      if (e.sitelinks?.enwiki) titles.set(e.sitelinks.enwiki.title, item)

    const found = new Map<string, Article>()
    for (const group of chunk([...titles.keys()], PAGES)) {
      const { query } = (await get(
        url('en.wikipedia.org', {
          action: 'query',
          prop: 'extracts|pageprops',
          ppprop: 'disambiguation',
          exintro: '1',
          explaintext: '1',
          exlimit: `${PAGES}`,
          titles: group.join('|'),
        })
      )) as Pages
      if (!query?.pages) throw new Error('Wikipedia answered without pages')
      for (const page of query.pages) {
        const item = titles.get(page.title)
        const isList = page.pageprops?.disambiguation !== undefined
        if (!item || !page.extract || isList) continue
        const path = encodeURIComponent(page.title.replace(/ /g, '_'))
        found.set(item, {
          title: page.title,
          url: `https://en.wikipedia.org/wiki/${path}`,
          intro: page.extract,
        })
      }
    }
    yield batch.map((item) => [item, found.get(item) ?? null])
  }
}
