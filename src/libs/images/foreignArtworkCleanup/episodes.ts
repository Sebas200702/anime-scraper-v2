/** The episode values behind the audit's contamination counts. */
import type { ForeignSeries } from '../foreignArtwork/episodeMatch.js'
import { titleKey } from '../foreignArtwork/names.js'
import { parseArtworkUrl } from '../foreignArtwork/urls.js'
import type { ThumbKey, TitleKey } from './types.js'

export interface EpisodeValues {
  number: number
  title: string | null
  aired: string | null
  thumbs: { mediaType: string; source: string; src: string }[]
}

/** Same predicates as `contamination`, returning rows instead of counts. */
export const contaminatedEpisodes = (
  animeId: number,
  stored: readonly EpisodeValues[],
  foreign: readonly ForeignSeries[]
) => {
  const all = foreign.flatMap((series) => series.episodes)
  const ids = new Set(foreign.map((series) => series.id))
  const images = new Set(
    all.flatMap((e) => (e.image ? [parseArtworkUrl(e.image)?.path] : []))
  )
  const thumbs: ThumbKey[] = []
  const titles: TitleKey[] = []
  const dates: { animeId: number; number: number; date: string }[] = []
  for (const episode of stored) {
    const { number } = episode
    for (const thumb of episode.thumbs) {
      const ref = parseArtworkUrl(thumb.src)
      if (ref?.provider !== 'tvdb') continue
      const bySeries = ref.kind === 'series' && ids.has(ref.id ?? 0)
      if (bySeries || images.has(ref.path))
        thumbs.push({ animeId, number, ...thumb })
    }
    const same = all.filter((e) => e.number === number)
    const key = titleKey(episode.title)
    if (
      episode.title &&
      key &&
      !/^(episode|episodio|ep|第)\d+/.test(key) &&
      same.some((e) => titleKey(e.name) === key)
    )
      titles.push({ animeId, number, title: episode.title })
    const date = episode.aired?.slice(0, 10)
    if (date && same.some((e) => e.aired === date))
      dates.push({ animeId, number, date })
  }
  return { thumbs, titles, dates }
}
