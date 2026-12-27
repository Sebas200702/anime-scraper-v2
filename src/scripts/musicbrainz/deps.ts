/** The real sources, each with its own pace and its cache under one dir. */
import { transportGet } from '../../libs/images/music/http.js'
import { createJsonStore } from '../../libs/images/music/state.js'
import { createSparqlClient } from '../../libs/images/wikidata/client.js'
import { transportGet as sparqlGet } from '../../libs/images/wikidata/http.js'
import { createAppleGet } from '../../libs/music/apple/http.js'
import { createBrainzClient } from '../../libs/musicbrainz/client.js'
import { cleanStore } from '../../libs/musicbrainz/occupations.js'
import type { Deps } from '../../libs/musicbrainz/resolve.js'
import { createStores } from '../../libs/musicbrainz/stores.js'

export const createDeps = (dir: string): Deps => ({
  brainz: createBrainzClient({
    http: transportGet,
    store: createJsonStore(`${dir}/answers`),
  }),
  sparql: createSparqlClient({
    http: sparqlGet,
    store: cleanStore(createJsonStore(`${dir}/wikidata`)),
    maxAttempts: 5,
    requireBindings: true,
  }),
  stores: createStores({
    store: createJsonStore(`${dir}/stores`),
    apple: createAppleGet(),
    deezer: async (url) => {
      const res = await transportGet(url, {
        headers: { 'user-agent': 'music-metadata-fetch/1.0' },
      })
      if (res.status !== 200) throw new Error(`deezer answered ${res.status}`)
      return JSON.parse(res.text)
    },
  }),
})
