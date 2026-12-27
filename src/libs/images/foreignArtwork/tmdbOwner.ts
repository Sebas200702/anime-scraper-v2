import { TMDB_BASE, tmdbApiKey } from '../../../services/tmdb.js'
import { createClient } from './http.js'
import type { OwnerRecord } from './ownerCache.js'
import type { OwnerKind } from './types.js'

export const TMDB_CONCURRENCY = 6

const get = createClient('TMDB', TMDB_CONCURRENCY, async () => ({
  Accept: 'application/json',
}))

interface Titled {
  name?: string
  title?: string
}

interface Details extends Titled {
  original_name?: string
  original_title?: string
  original_language?: string
  first_air_date?: string
  last_air_date?: string
  release_date?: string
  overview?: string
  poster_path?: string | null
  backdrop_path?: string | null
  genres?: { name?: string }[]
  alternative_titles?: { results?: Titled[]; titles?: Titled[] }
  translations?: { translations?: { data?: Titled }[] }
  external_ids?: { tvdb_id?: number | null; imdb_id?: string | null }
  images?: Record<string, { file_path: string }[]>
}

export const loadTmdbOwner = async (
  kind: OwnerKind,
  id: number
): Promise<OwnerRecord> => {
  const data = await get<Details>(
    `${TMDB_BASE}/${kind}/${id}?api_key=${encodeURIComponent(tmdbApiKey())}` +
      '&language=en-US&include_image_language=en,ja,null' +
      '&append_to_response=images,alternative_titles,external_ids,translations'
  )
  if (!data) return { owner: null, files: [] }
  const names = [
    data,
    { name: data.original_name, title: data.original_title },
    ...(data.alternative_titles?.results ?? []),
    ...(data.alternative_titles?.titles ?? []),
    ...(data.translations?.translations ?? []).map((t) => t.data ?? {}),
  ]
    .flatMap((entry) => [entry.name, entry.title])
    .filter((name): name is string => !!name)
  const files = [
    ...Object.values(data.images ?? {})
      .flat()
      .map((image) => image.file_path),
    data.poster_path,
    data.backdrop_path,
  ].filter((path): path is string => !!path)
  return {
    owner: {
      provider: 'tmdb',
      kind,
      id,
      names: [...new Set(names)],
      year:
        Number((data.first_air_date ?? data.release_date)?.slice(0, 4)) || null,
      endYear: Number(data.last_air_date?.slice(0, 4)) || null,
      genres: (data.genres ?? []).map((g) => g.name ?? '').filter(Boolean),
      language: data.original_language ?? null,
      malIds: [],
      links: {
        tvdb: data.external_ids?.tvdb_id ?? undefined,
        imdb: data.external_ids?.imdb_id ?? undefined,
      },
      overview: data.overview?.slice(0, 240),
      files,
    },
    files,
  }
}
