/**
 * MusicBrainz from the local index; Wikidata, Apple and Deezer from their
 * services, one request at a time each and cached under one dir.
 */
import { createReadStream } from 'node:fs'
import { transportGet } from '../../libs/images/music/http.js'
import { createJsonStore } from '../../libs/images/music/state.js'
import { createSparqlClient } from '../../libs/images/wikidata/client.js'
import { transportGet as sparqlGet } from '../../libs/images/wikidata/http.js'
import { createAppleGet } from '../../libs/music/apple/http.js'
import { splitLines } from '../../libs/musicbrainz/dump/lines.js'
import { indexSource } from '../../libs/musicbrainz/dump/source.js'
import { cleanStore } from '../../libs/musicbrainz/occupations.js'
import type { Deps } from '../../libs/musicbrainz/resolve.js'
import { createStores } from '../../libs/musicbrainz/stores.js'
import { DIR, INDEX_DIR } from './options.js'

const readRows = async <T>(path: string): Promise<T[]> => {
  const rows: T[] = []
  for await (const line of splitLines(createReadStream(path, 'utf8')))
    if (line) rows.push(JSON.parse(line) as T)
  return rows
}

/** Calls one after another: each source paces itself on the previous call. */
export const serial = <A extends unknown[], R>(
  call: (...args: A) => Promise<R>
) => {
  let queue: Promise<unknown> = Promise.resolve()
  return (...args: A): Promise<R> => {
    const run = queue.then(() => call(...args))
    queue = run.catch(() => {})
    return run
  }
}

export const createDeps = async (): Promise<Deps> => {
  const sparql = createSparqlClient({
    http: sparqlGet,
    store: cleanStore(createJsonStore(`${DIR}/wikidata`)),
    maxAttempts: 5,
    requireBindings: true,
  })
  return {
    brainz: indexSource(
      await readRows(`${INDEX_DIR}/artists.jsonl`),
      await readRows(`${INDEX_DIR}/credits.jsonl`)
    ),
    sparql: { query: serial(sparql.query) },
    stores: createStores({
      store: createJsonStore(`${DIR}/stores`),
      apple: serial(createAppleGet()),
      deezer: async (url) => {
        const res = await transportGet(url, {
          headers: { 'user-agent': 'music-metadata-fetch/1.0' },
        })
        if (res.status !== 200) throw new Error(`deezer answered ${res.status}`)
        return JSON.parse(res.text)
      },
    }),
  }
}
