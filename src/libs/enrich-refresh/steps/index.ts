/** The list, in run order. A new source is one more entry. */
import type { db as Database } from '../../db.js'
import { createProfiles } from '../../images/authors/profile.js'
import { createSparqlClient } from '../../images/wikidata/client.js'
import { transportGet } from '../../images/wikidata/http.js'
import { createAppleGet } from '../../music/apple/http.js'
import type { createThemesPages } from '../themes.js'
import type { Step } from '../types.js'
import { aboutStep } from './about.js'
import { photoDeps } from './artistPhotos.js'
import { artistImagesStep } from './artists.js'
import { type AuthorOptions, authorSteps } from './authors.js'
import { entityStep } from './entity.js'
import { magazineLogosStep, studioLogosStep } from './logos.js'
import { mangaVolumesStep } from './mangaVolumes.js'
import { musicStep } from './music.js'
import { wikidataStep } from './wikidata.js'

export const refreshSteps = (
  db: typeof Database,
  themes: ReturnType<typeof createThemesPages>,
  { rate, ...authors }: AuthorOptions & { rate?: number } = {}
): Step[] => {
  const cache = new Map<string, unknown>()
  /** The deadline of the batch being run. */
  let until = Number.POSITIVE_INFINITY
  // Query answers live for this run only.
  const client = createSparqlClient({
    http: transportGet,
    store: {
      get: async <T>(key: string) => cache.get(key) as T | undefined,
      set: async (key, value) => void cache.set(key, value),
    },
    maxAttempts: 5,
    requireBindings: true,
    deadline: () => until,
  })
  const steps = [
    aboutStep(db),
    ...(['staff', 'character', 'producer', 'artist'] as const).map((kind) =>
      wikidataStep(db, client, kind)
    ),
    ...(['staff', 'artist', 'character', 'studio', 'magazine'] as const).map(
      (kind) => entityStep(db, client, kind, themes.artists)
    ),
    musicStep(createAppleGet()),
    artistImagesStep(
      db,
      themes.pages,
      photoDeps(db, client, () => until)
    ),
    mangaVolumesStep(db, client, () => until),
    studioLogosStep(),
    magazineLogosStep(),
    ...authorSteps(db, createProfiles({ rate }), {
      parallel: rate,
      ...authors,
    }),
  ]
  return steps.map((step) => ({
    ...step,
    run: (ids, deadline = Number.POSITIVE_INFINITY) => {
      until = deadline
      return step.run(ids, deadline)
    },
  }))
}
