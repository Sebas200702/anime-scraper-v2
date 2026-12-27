/** `images:studios` and `images:magazines`: logos for those without one. */
import { mediaRepository } from '../../../repositories/media.js'
import { tmdbApiKey } from '../../../services/tmdb.js'
import { hasTable } from '../../images/artists/store.js'
import { fileLogos, logoFiles } from '../../images/magazines/commons.js'
import { REVIEWED_LOGOS } from '../../images/magazines/reviewed.js'
import { runMagazines } from '../../images/magazines/run.js'
import { loadMagazines, writeLogos } from '../../images/magazines/store.js'
import { politeFetch } from '../../images/polite.js'
import {
  EXCLUDED_STUDIOS,
  REVIEWED_STUDIOS,
} from '../../images/studios/exclusions.js'
import { runStudios } from '../../images/studios/run.js'
import { loadStudios } from '../../images/studios/store.js'
import { createTmdb } from '../../images/studios/tmdb.js'
import type { Step } from '../types.js'
import { withRivals } from './rivals.js'
import { memoRows } from './shared.js'

export const studioLogosStep = (): Step => {
  const studios = memoRows(
    () => loadStudios(),
    (s) => s.producerId
  )
  const catalog = memoRows(
    () => loadStudios(true),
    (s) => s.producerId
  )
  // Answers of this run only: the next one asks again.
  const answers = new Map<string, string>()
  return {
    name: 'images:studios',
    intervalDays: 90,
    batch: 50,
    candidates: async () => (await studios.all()).map((s) => s.producerId),
    async run(ids) {
      if (!tmdbApiKey()) throw new Error('TMDB_API_KEY is not set')
      const tmdb = createTmdb({
        key: tmdbApiKey(),
        fetch: (url) =>
          politeFetch(
            url,
            { headers: { 'User-Agent': 'anime-image-backfill/1.0' } },
            undefined,
            20_000
          ),
        sleep: (ms) => Bun.sleep(ms),
        read: async (name) => answers.get(name) ?? null,
        write: async (name, text) => void answers.set(name, text),
      })
      const due = await studios.pick(ids)
      const judged = await withRivals(due, await catalog.all(), tmdb.companies)
      const wanted = new Set(ids)
      const counts = await runStudios(
        { dry: false },
        {
          studios: async () => judged,
          companies: tmdb.companies,
          logo: tmdb.logo,
          excluded: EXCLUDED_STUDIOS,
          reviewed: REVIEWED_STUDIOS,
          write: (rows) =>
            mediaRepository.saveMedia(
              rows.filter((r) => wanted.has(r.entityId)),
              'tmdb'
            ),
          save: async () => {},
        }
      )
      return { filled: counts.written }
    },
  }
}

/** Only logos reviewed by eye are written; others wait for a person. */
export const magazineLogosStep = (): Step => {
  const magazines = memoRows(loadMagazines, (m) => m.magazineId)
  return {
    name: 'images:magazines',
    intervalDays: 90,
    batch: Number.MAX_SAFE_INTEGER,
    // The logo table is the app's: nothing to do until it exists.
    candidates: async () =>
      (await hasTable('magazine_media'))
        ? (await magazines.all()).map((m) => m.magazineId)
        : [],
    async run(ids) {
      const counts = await runMagazines(
        { dry: false },
        {
          magazines: () => magazines.pick(ids),
          files: logoFiles,
          logos: fileLogos,
          reviewed: REVIEWED_LOGOS,
          write: writeLogos,
          save: async () => {},
        }
      )
      return { filled: counts.written }
    },
  }
}
