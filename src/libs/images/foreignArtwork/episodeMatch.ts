/** Which stored episode data is the data of a foreign TVDB series. */
import { titleKey } from './names.js'
import { parseArtworkUrl } from './urls.js'

export interface StoredEpisode {
  number: number
  title: string | null
  aired: string | null
  thumbs: string[]
}

export interface ForeignSeries {
  id: number
  episodes: {
    number: number
    name: string | null
    aired: string | null
    image: string | null
  }[]
}

const pathOf = (src: string | null) =>
  src ? (parseArtworkUrl(src)?.path ?? null) : null

export const contamination = (
  stored: readonly StoredEpisode[],
  foreign: readonly ForeignSeries[]
) => {
  const all = foreign.flatMap((series) => series.episodes)
  const ids = new Set(foreign.map((series) => series.id))
  const images = new Set(all.map((e) => pathOf(e.image)).filter(Boolean))
  const found = { thumbnails: 0, titles: 0, dates: 0 }
  for (const episode of stored) {
    for (const src of episode.thumbs) {
      const ref = parseArtworkUrl(src)
      if (ref?.provider !== 'tvdb') continue
      const bySeries = ref.kind === 'series' && ids.has(ref.id ?? 0)
      if (bySeries || images.has(ref.path)) found.thumbnails++
    }
    const same = all.filter((e) => e.number === episode.number)
    const title = titleKey(episode.title)
    if (
      title &&
      !/^(episode|episodio|ep|第)\d+/.test(title) &&
      same.some((e) => titleKey(e.name) === title)
    )
      found.titles++
    const date = episode.aired?.slice(0, 10)
    if (date && same.some((e) => e.aired === date)) found.dates++
  }
  return found
}
