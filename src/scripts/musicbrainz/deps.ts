/**
 * MusicBrainz from the local index; Wikidata, Apple and Deezer from their
 * services, one request at a time each and cached under one dir.
 */
import { transportGet } from '../../libs/images/music/http.js'
import { createJsonStore } from '../../libs/images/music/state.js'
import { createSparqlClient } from '../../libs/images/wikidata/client.js'
import { transportGet as sparqlGet } from '../../libs/images/wikidata/http.js'
import { createAppleGet } from '../../libs/music/apple/http.js'
import type { Source } from '../../libs/musicbrainz/api.js'
import { indexSource } from '../../libs/musicbrainz/dump/source.js'
import { cleanStore } from '../../libs/musicbrainz/occupations.js'
import { createStores } from '../../libs/musicbrainz/stores.js'
import { DIR, INDEX_DIR, readRows } from './options.js'
import { wikimediaTurn } from './wikimedia.js'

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

export const createSource = async (): Promise<Source> =>
  indexSource(
    await readRows(`${INDEX_DIR}/artists.jsonl`),
    await readRows(`${INDEX_DIR}/credits.jsonl`)
  )

export const createServices = () => {
  const sparql = createSparqlClient({
    http: async (url, init) => {
      await wikimediaTurn()
      return sparqlGet(url, init)
    },
    store: cleanStore(createJsonStore(`${DIR}/wikidata`)),
    // A 429 pauses the run for as long as it lasts.
    maxAttempts: Number.POSITIVE_INFINITY,
    requireBindings: true,
  })
  return {
    // Two or three queries at a time are welcome.
    sparql,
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
