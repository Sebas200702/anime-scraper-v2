import { CONFIG } from '../../../config/config.js'
import { authenticate } from '../../tvdb.js'
import { createClient } from './http.js'
import type { OwnerRecord } from './ownerCache.js'
import type { OwnerKind } from './types.js'
import { parseArtworkUrl } from './urls.js'

export const TVDB_CONCURRENCY = 3

const get = createClient('TVDB', TVDB_CONCURRENCY, async () => ({
  Authorization: `Bearer ${await authenticate()}`,
}))

interface Named {
  name?: string | null
}

interface Extended {
  name?: string
  aliases?: Named[]
  translations?: { nameTranslations?: (Named & { aliases?: string[] })[] }
  firstAired?: string
  lastAired?: string
  first_release?: { date?: string }
  year?: string
  genres?: Named[]
  originalLanguage?: string
  overview?: string
  remoteIds?: { id?: string; sourceName?: string }[]
  artworks?: { image?: string }[]
  seasons?: { id: number }[]
}

const yearOf = (date: string | undefined) => Number(date?.slice(0, 4)) || null

export const loadTvdbOwner = async (
  kind: OwnerKind,
  id: number
): Promise<OwnerRecord> => {
  const endpoint = kind === 'movie' ? 'movies' : 'series'
  const data = (
    await get<{ data?: Extended }>(
      `${CONFIG.TVDB_BASE}/${endpoint}/${id}/extended?meta=translations&short=false`
    )
  )?.data
  if (!data) return { owner: null, files: [] }
  const names = [
    data.name,
    ...(data.aliases ?? []).map((alias) => alias.name),
    ...(data.translations?.nameTranslations ?? []).map((t) => t.name),
  ].filter((name): name is string => !!name)
  const remote = (source: RegExp) =>
    (data.remoteIds ?? []).filter((r) => source.test(r.sourceName ?? ''))
  return {
    owner: {
      provider: 'tvdb',
      kind,
      id,
      names: [...new Set(names)],
      year:
        yearOf(data.firstAired ?? data.first_release?.date) ??
        (Number(data.year) || null),
      endYear: yearOf(data.lastAired),
      genres: (data.genres ?? []).map((g) => g.name ?? '').filter(Boolean),
      language: data.originalLanguage ?? null,
      malIds: remote(/myanimelist/i)
        .map((r) => Number(r.id))
        .filter(Boolean),
      links: {
        tmdb: Number(remote(/themoviedb/i)[0]?.id) || undefined,
        imdb: remote(/imdb/i)[0]?.id,
        anidb: remote(/anidb/i)[0]?.id,
      },
      overview: data.overview?.slice(0, 240),
    },
    files: (data.artworks ?? []).flatMap((art) => {
      const ref = art.image ? parseArtworkUrl(art.image) : null
      return ref ? [ref.path] : []
    }),
    seasonIds: (data.seasons ?? []).map((season) => season.id),
  }
}
