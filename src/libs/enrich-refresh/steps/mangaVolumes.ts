import {
  createWikiVolumesStore,
  findWorksLackingVolumes,
} from '../../../repositories/mangaWikiVolumes.js'
/** `manga:volumes`: volumes of chapters, from the lists of Wikipedia. */
import type { db as Database } from '../../db.js'
import { createDefaultProxyPool } from '../../images/anizip/pool.js'
import type { SparqlClient } from '../../images/wikidata/client.js'
import {
  type HttpGet,
  USER_AGENT,
  transportGet,
} from '../../images/wikidata/http.js'
import { createPages, runWikiVolumes } from '../../manga-wiki-volumes/index.js'
import { send } from '../../transport.js'
import type { Step } from '../types.js'

/** Per proxy: one address alone is asked to slow down after a few pages. */
const PROXY_LIMITS = { perSecond: 1, perMinute: 10 }
const PARALLEL = 20

/** A page takes about 3 s: past this the proxy is the slow one, try another. */
const PAGE_TIMEOUT_MS = 20_000

const proxied: HttpGet = (url, options = {}) =>
  send({
    url,
    method: 'GET',
    headers: { 'user-agent': USER_AGENT },
    proxy: options.proxy,
    headersTimeoutMs: PAGE_TIMEOUT_MS,
    bodyTimeoutMs: PAGE_TIMEOUT_MS,
    signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
  })

/** Through the proxy pool when there is one, else direct and slowly. */
const transport = async () => {
  const pool = await createDefaultProxyPool(proxied, PROXY_LIMITS)
  return pool.size() > 0
    ? { http: (url: string) => pool.request(url), parallel: PARALLEL }
    : { http: transportGet }
}

export const mangaVolumesStep = (
  db: typeof Database,
  client: Pick<SparqlClient, 'query'>,
  deadline: () => number
): Step => {
  let shared: ReturnType<typeof transport> | undefined
  return {
    name: 'manga:volumes',
    intervalDays: 30,
    batch: 200,
    candidates: () => findWorksLackingVolumes(db),
    async run(ids) {
      const { filled } = await runWikiVolumes(ids, {
        client,
        // Pages are large: kept for this batch only.
        pages: createPages({ ...(await (shared ??= transport())), deadline }),
        store: createWikiVolumesStore(db),
      })
      return { filled }
    },
  }
}
