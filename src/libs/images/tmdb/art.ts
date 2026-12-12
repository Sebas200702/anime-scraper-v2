/**
 * TMDB title logos and backdrops for anime that lack them.
 *
 * TVDB has no clear logo for part of the catalogue while TMDB often does
 * (Attack on Titan: 14 logos, Jujutsu Kaisen: 13). `/images` is asked for
 * English, Japanese and language-less art; logos keep English first, then
 * Japanese, backdrops keep text-less art first (it reads behind a title).
 */
import type { NewMedia } from '../../../types/index.js'

export const TMDB_ART_SOURCE = 'tmdb'
/** After TVDB (30), ani.zip (45) and Wikidata (50). */
export const TMDB_ART_PRIORITY = 55

/** Rows kept per media type. */
export const TMDB_ART_CAPS = { clearlogo: 6, background: 8 } as const

export interface TmdbArtImage {
  file_path: string
  iso_639_1?: string | null
  vote_average?: number
}

export interface TmdbArtPayload {
  logos?: TmdbArtImage[]
  backdrops?: TmdbArtImage[]
}

const ISO_639_2: Readonly<Record<string, string>> = { en: 'eng', ja: 'jpn' }

const rank = (order: readonly (string | null)[]) => (image: TmdbArtImage) => {
  const index = order.indexOf(image.iso_639_1 ?? null)
  return index === -1 ? order.length : index
}

const pick = (
  images: TmdbArtImage[] | undefined,
  order: readonly (string | null)[],
  cap: number
) => {
  const byRank = rank(order)
  return [...(images ?? [])]
    .filter((image) => image.file_path)
    .sort(
      (a, b) =>
        byRank(a) - byRank(b) || (b.vote_average ?? 0) - (a.vote_average ?? 0)
    )
    .slice(0, cap)
}

/**
 * Rows for the media types an anime is missing.
 *
 * @param animeId - MAL id
 * @param payload - TMDB `/images` answer
 * @param missing - Media types the anime has no row of
 */
export const tmdbArtItems = (
  animeId: number,
  payload: TmdbArtPayload,
  missing: readonly string[]
): NewMedia[] => {
  const chosen: [string, TmdbArtImage[]][] = [
    [
      'clearlogo',
      pick(payload.logos, ['en', 'ja', null], TMDB_ART_CAPS.clearlogo),
    ],
    [
      'background',
      pick(payload.backdrops, [null, 'en', 'ja'], TMDB_ART_CAPS.background),
    ],
  ]
  return chosen
    .filter(([mediaType]) => missing.includes(mediaType))
    .flatMap(([mediaType, images]) =>
      images.map((image) => ({
        entityType: 'anime' as const,
        entityId: animeId,
        mediaType,
        src: `https://image.tmdb.org/t/p/original${image.file_path}`,
        size: 'default',
        source: TMDB_ART_SOURCE,
        priority: TMDB_ART_PRIORITY,
        language: ISO_639_2[image.iso_639_1 ?? ''] ?? null,
      }))
    )
}
