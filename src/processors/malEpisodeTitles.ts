import {
  parseEpisodeListPage,
  pickEpisodeTitle,
} from '../libs/mal/episodeList.js'
import type { MalEpisodeTitlesRaw } from '../services/malEpisodeTitles.js'
import type { ScrapingTask } from '../types/index.js'

export interface MalEpisodeTitlesResult {
  animeId: number
  episodes: { number: number; title: string | null; aired: string | null }[]
}

/**
 * Merges the pages of an anime's episode list into `{number, title, aired}`
 * (title by English > romaji > Japanese). `null` when MAL lists nothing
 * usable, so the writer is never called with an empty set.
 */
export const processMalEpisodeTitles = (
  raw: MalEpisodeTitlesRaw,
  _task: ScrapingTask
): MalEpisodeTitlesResult | null => {
  const byNumber = new Map<number, MalEpisodeTitlesResult['episodes'][number]>()
  for (const html of raw.pages) {
    for (const row of parseEpisodeListPage(html).rows) {
      if (byNumber.has(row.number)) continue
      byNumber.set(row.number, {
        number: row.number,
        title: pickEpisodeTitle(row),
        aired: row.aired,
      })
    }
  }
  const episodes = [...byNumber.values()].sort((a, b) => a.number - b.number)
  return episodes.length > 0 ? { animeId: raw.animeId, episodes } : null
}
