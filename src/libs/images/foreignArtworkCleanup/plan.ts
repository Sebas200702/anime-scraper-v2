/** Report + database -> what the SQL files must do. */
import { readFile } from 'node:fs/promises'
import type { Client } from 'pg'
import type { Catalogue } from '../foreignArtwork/data.js'
import type { ForeignSeries } from '../foreignArtwork/episodeMatch.js'
import { CACHE_DIR } from '../foreignArtwork/ownerCache.js'
import type { Entry } from '../foreignArtwork/report.js'
import { keepLastPosters, lostCoverage } from './coverage.js'
import { readEpisodes, readMedia } from './data.js'
import { contaminatedEpisodes } from './episodes.js'
import { decideIds } from './idEvidence.js'
import { selectRows } from './select.js'
import type { CleanupPlan, ThumbKey, TitleKey } from './types.js'

export interface Report {
  entries: Entry[]
  episodes: { malId: number; series: number[] }[]
}

const readSeries = async (id: number): Promise<ForeignSeries> =>
  JSON.parse(await readFile(`${CACHE_DIR}/episodes/${id}.json`, 'utf8'))

export const buildPlan = async (
  client: Client,
  catalogue: Catalogue,
  report: Report
) => {
  const animeIds = [...new Set(report.entries.map((e) => e.malId))]
  const media = await readMedia(client, animeIds)
  const selected = selectRows(report.entries, media)
  const posters = keepLastPosters(media.values(), selected.rows)
  const { changes, kept } = await decideIds(catalogue, report.entries)
  const thumbs: ThumbKey[] = []
  const titles: TitleKey[] = []
  const dates: { animeId: number; number: number; date: string }[] = []
  for (const row of report.episodes) {
    const found = contaminatedEpisodes(
      row.malId,
      await readEpisodes(client, row.malId),
      await Promise.all(row.series.map(readSeries))
    )
    thumbs.push(...found.thumbs)
    titles.push(...found.titles)
    dates.push(...found.dates)
  }
  const plan: CleanupPlan = {
    media: posters.rows,
    ids: changes,
    thumbs,
    titles,
  }
  return {
    plan,
    kept,
    dates,
    shared: selected.shared,
    missing: selected.missing,
    lastPosters: posters.kept,
    lost: lostCoverage(media.values(), posters.rows),
  }
}

export type PlanResult = Awaited<ReturnType<typeof buildPlan>>
