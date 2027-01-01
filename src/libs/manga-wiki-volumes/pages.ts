import { chunk } from '../../utils/chunk.js'
import type { SparqlClient } from '../images/wikidata/client.js'
import {
  DeferredError,
  MAX_RETRY_AFTER_MS,
} from '../images/wikidata/deferred.js'
import { type HttpGet, sleep } from '../images/wikidata/http.js'

const API = 'https://en.wikipedia.org/w/api.php'
const TITLES_PER_CALL = 20
const ATTEMPTS = 8
/** Between calls; doubles each time Wikipedia asks to slow down. */
const GAP_MS = 2_000
const MAX_GAP_MS = 16_000

export interface Article {
  readonly title: string
  /** It covers other works too: the list has to agree with other sources. */
  readonly isShared: boolean
}

// In this order the query takes a second; the optimizer starts from every
// article of Wikipedia and times out.
const select = (ids: readonly number[], variables: string, about: string) =>
  `SELECT ${variables} WHERE {
  hint:Query hint:optimizer "None" .
  VALUES ?id { ${ids.map((id) => `"${Math.trunc(id)}"`).join(' ')} }
  ?item wdt:P4087 ?id .
  ${about}
  ?article schema:about ?about .
  ?article schema:isPartOf <https://en.wikipedia.org/> .
  ?article schema:name ?title .
}`

/**
 * English article of each MyAnimeList manga id (P4087): its own, else the one
 * of its franchise (P8345), whole (P361) or original (P144).
 */
export const findArticles = async (
  client: Pick<SparqlClient, 'query'>,
  ids: readonly number[]
): Promise<Map<number, Article>> => {
  const own = await client.query(
    `${select(
      ids,
      '?id ?title (COUNT(DISTINCT ?any) AS ?works)',
      '?item wdt:P4087 ?any . BIND(?item AS ?about)'
    )} GROUP BY ?id ?title`
  )
  const wider = await client.query(
    select(
      ids,
      'DISTINCT ?id ?title',
      'VALUES ?link { wdt:P8345 wdt:P361 wdt:P144 } ?item ?link ?about .'
    )
  )
  const articles = new Map<number, Article>()
  for (const [answer, isWider] of [
    [own, false],
    [wider, true],
  ] as const)
    for (const { id, title, works } of answer.results?.bindings ?? []) {
      if (!id?.value || !title?.value || articles.has(Number(id.value)))
        continue
      articles.set(Number(id.value), {
        title: title.value,
        isShared: isWider || Number(works?.value) > 1,
      })
    }
  return articles
}

interface Answer {
  continue?: Record<string, string>
  query?: {
    normalized?: { from: string; to: string }[]
    redirects?: { from: string; to: string }[]
    pages?: {
      title: string
      revisions?: { slots: { main: { content: string } } }[]
    }[]
  }
}

export interface PagesDeps {
  http: HttpGet
  wait?: (ms: number) => Promise<void>
  deadline?: () => number
  /** Calls at once; above 1 the pace is the one of the proxy pool. */
  parallel?: number
}

/** Wikitext by title, following redirects; each page is asked once per run. */
export const createPages = ({
  http,
  wait = sleep,
  deadline = () => Number.POSITIVE_INFINITY,
  parallel = 1,
}: PagesDeps) => {
  const pages = new Map<string, string>()
  const moved = new Map<string, string>()
  const asked = new Set<string>()
  let gap = parallel > 1 ? 0 : GAP_MS

  const call = async (params: Record<string, string>): Promise<Answer> => {
    for (let attempt = 1; ; attempt++) {
      await wait(gap)
      const res = await http(`${API}?${new URLSearchParams(params)}`)
      if (res.status === 200) {
        const answer = JSON.parse(res.text) as Answer & { error?: unknown }
        if (!answer.error) return answer
      } else if (res.status !== 429 && res.status < 500) {
        throw new Error(`Wikipedia failed: HTTP ${res.status}`)
      }
      if (res.status === 429) gap = Math.min(gap * 2, MAX_GAP_MS)
      if (attempt >= ATTEMPTS) throw new Error('Wikipedia kept failing')
      const asks = Number(res.headers.get('retry-after')) * 1_000
      const pause = asks > 0 ? asks : 5_000 * 2 ** (attempt - 1)
      if (pause > MAX_RETRY_AFTER_MS || Date.now() + pause >= deadline())
        throw new DeferredError()
      await wait(pause)
    }
  }

  const loadBatch = async (batch: readonly string[]) => {
    let next: Record<string, string> | undefined = {}
    while (next) {
      const answer: Answer = await call({
        action: 'query',
        prop: 'revisions',
        rvprop: 'content',
        rvslots: 'main',
        redirects: '1',
        format: 'json',
        formatversion: '2',
        maxlag: '5',
        titles: batch.join('|'),
        ...next,
      })
      const { normalized = [], redirects = [] } = answer.query ?? {}
      for (const { from, to } of [...normalized, ...redirects])
        moved.set(from, to)
      for (const { title, revisions } of answer.query?.pages ?? []) {
        const text = revisions?.[0]?.slots.main.content
        if (text) pages.set(title, text)
      }
      next = answer.continue
    }
    for (const title of batch) asked.add(title)
  }

  const load = async (titles: readonly string[]) => {
    const missing = [...new Set(titles)].filter((title) => !asked.has(title))
    const batches = chunk(missing, TITLES_PER_CALL)
    for (const group of chunk(batches, parallel))
      await Promise.all(group.map(loadBatch))
  }

  const resolve = (title: string): string => {
    let current = title
    for (let hop = 0; hop < 4; hop++) current = moved.get(current) ?? current
    return current
  }

  return { load, resolve, get: (title: string) => pages.get(resolve(title)) }
}

export type Pages = ReturnType<typeof createPages>

/** Pages that list the chapters of an article, when it has its own. */
export const listTitles = (article: string): string[] => {
  const name = article.replace(/ \([^)]*\)$/, '')
  return [`List of ${name} chapters`, `List of ${name} volumes`]
}

/** Parts a list page includes or links: `List of X chapters (1–186)`. */
export const linkedLists = (text: string): string[] => {
  const names = text.matchAll(
    /(?:\[\[|\{\{:|\|)\s*(List of [^[\]{}|#\n']*(?:chapters|volumes)[^[\]{}|#\n']*)/g
  )
  return [...new Set([...names].flatMap(([, name]) => name?.trim() ?? []))]
}
