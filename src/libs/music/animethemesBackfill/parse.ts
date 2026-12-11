import {
  extractMalId,
  generateAudioUrl,
  generateVideoUrl,
  resolveThemeSequences,
} from '../../../processors/animeThemes.js'
import { normalizeMusicType } from '../../../shared/vocabulary/index.js'
import type {
  ParsedAnime,
  ParsedTheme,
  ThemeEntry,
  ThemeType,
} from './types.js'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null
const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter(isObject) : []
const int = (value: unknown): number | null => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

/** MAL anime id from the `resources` include (external_id, else the link). */
const readMalId = (resources: Json[]): number | null => {
  const mal = resources.find((r) => r.site === 'MyAnimeList')
  const external = int(mal?.external_id)
  if (external) return external
  return extractMalId(
    resources.map((r) => ({
      site: String(r.site ?? ''),
      link: typeof r.link === 'string' ? r.link : undefined,
    }))
  )
}

const parseEntries = (raw: Json): ThemeEntry[] =>
  list(raw.animethemeentries).flatMap((entry) => {
    const id = int(entry.id)
    if (!id) return []
    const videos = list(entry.videos).flatMap((video) => {
      const videoId = int(video.id)
      const videoUrl =
        typeof video.basename === 'string'
          ? generateVideoUrl(video.basename)
          : null
      if (!videoId || !videoUrl) return []
      const audio = isObject(video.audio) ? video.audio : {}
      return [
        {
          id: videoId,
          resolution: String(video.resolution ?? ''),
          videoUrl,
          audioUrl:
            generateAudioUrl(
              typeof audio.basename === 'string' ? audio.basename : null
            ) ?? '',
        },
      ]
    })
    return [{ id, version: int(entry.version) ?? 1, videos }]
  })

const parseThemes = (anime: Json): ParsedTheme[] => {
  const raw = list(anime.animethemes).flatMap((theme) => {
    const type = normalizeMusicType(
      String(theme.type ?? '')
    ) as ThemeType | null
    const id = int(theme.id)
    if (!type || !id) return []
    const song = isObject(theme.song) ? theme.song : {}
    return [
      {
        id,
        type,
        rawSequence: int(theme.sequence),
        title: typeof song.title === 'string' ? song.title : '',
        entries: parseEntries(theme),
      },
    ]
  })
  const sequences = resolveThemeSequences(
    raw.map((t) => ({ id: t.id, type: t.type, sequence: t.rawSequence }))
  )
  return raw.map(({ rawSequence: _ignored, ...theme }) => ({
    ...theme,
    sequence: sequences.get(theme.id) ?? null,
  }))
}

/**
 * Parses an `api.animethemes.moe/anime` response (themes included) into the
 * shape the matcher needs. Anime without a MAL id are dropped, except that a
 * single-anime request may pass its id as `fallbackIds`.
 */
export const parseAnimeThemesResponse = (
  json: unknown,
  fallbackIds: number[] = []
): ParsedAnime[] => {
  if (!isObject(json)) return []
  const animes = list(json.anime)
  const useFallback = animes.length === 1 && fallbackIds.length === 1
  const out: ParsedAnime[] = []
  for (const anime of animes) {
    const malId =
      readMalId(list(anime.resources)) ??
      (useFallback ? (fallbackIds[0] ?? null) : null)
    if (!malId) continue
    out.push({
      malId,
      slug: typeof anime.slug === 'string' ? anime.slug : '',
      themes: parseThemes(anime),
    })
  }
  return out
}
