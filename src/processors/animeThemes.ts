import type {
  AnimeThemesArtistNextData,
  AnimeThemesNextData,
} from 'types/animeThemesApi.js'
import { normalizeMusicType } from '../shared/vocabulary/index.js'
import type {
  AnimeArtistProcessorResult,
  AnimeMusicProcessorResult,
  ScrapingTask,
} from '../types/index.js'
export function extractMalId(
  resources: { site: string; link?: string }[]
): number | null {
  const malResource = resources.find(
    (r) => r.site === 'MyAnimeList' || r.link?.includes('myanimelist.net')
  )

  if (!malResource?.link) return null

  // Solo `/anime/{id}`: aceptar cualquier segmento colaba ids de manga
  // (`/manga/123`) como si fueran del anime 123.
  const regex = /myanimelist\.net\/anime\/(\d+)/
  const match = regex.exec(malResource.link)

  if (!match) return null

  return Number(match[1])
}

// Generate audio URL from basename
//
// Ojo con el host y el basename: el audio vive en `a.animethemes.moe/{ogg}` y el
// vídeo en `v.animethemes.moe/{basename}`. La versión anterior armaba
// `animethemes.moe/audio/{basename del video}` y **todas** las filas daban 404
// (además el basename era el del vídeo, no el del audio: `video.audio.basename`).
export function generateAudioUrl(audioBasename?: string | null) {
  if (!audioBasename) return null
  return `https://a.animethemes.moe/${audioBasename}`
}

// Generate video URL from basename
export function generateVideoUrl(basename: string) {
  if (!basename) return null
  return `https://v.animethemes.moe/${basename}`
}
/**
 * Id de **persona** de MAL desde los recursos de un artista de AnimeThemes.
 *
 * Las fichas de artista enlazan a `myanimelist.net/people/{id}` (no a
 * `/anime/`), así que el extractor de anime no sirve aquí: con el regex de
 * anime, `artist.mal_id` quedaba siempre en NULL.
 */
export function extractPersonId(
  resources: { site: string; link?: string }[]
): number | null {
  const mal = resources.find((r) =>
    (r.link ?? '').includes('myanimelist.net/people/')
  )
  const id = mal?.link?.match(/myanimelist\.net\/people\/(\d+)/)?.[1]
  return id ? Number(id) : null
}

export const processArtist = (
  rawData: AnimeThemesArtistNextData,
  task: ScrapingTask
) => {
  const artistData = rawData.pageProps.artist

  const malId = extractPersonId(artistData.resources)
  console.log(`Processing artist: ${artistData.name} (MAL ID: ${malId})`)

  const artistResult: AnimeArtistProcessorResult = {
    artist: {
      malId,
      name: artistData.name,
    },
    artistMedias: artistData.images.map((image) => {
      let size: 'large' | 'small' | 'default'
      if (image.facet === 'Large Cover') {
        size = 'large'
      } else if (image.facet === 'Small Cover') {
        size = 'small'
      } else {
        size = 'default'
      }
      return {
        artistName: artistData.name,
        entityType: 'artist',
        mediaType: 'picture',
        src: image.link,
        size,
      }
    }),
  }
  return artistResult
}

export const processAnimeThemes = (
  rawData: AnimeThemesNextData,
  task: ScrapingTask
) => {
  // Solo OP y ED (S5): otros tipos (p. ej. insert songs) no entran al catálogo.
  const themesData = rawData.pageProps.anime.themes.filter((theme) =>
    normalizeMusicType(theme.type)
  )
  const anime_id = extractMalId(rawData.pageProps.anime.resources)

  const animeThemesResult: AnimeMusicProcessorResult = {
    animeMusics: anime_id
      ? themesData.map((theme) => ({
          animeId: anime_id,
          musicId: theme.id,
        }))
      : [],
    musics: themesData.map((theme) => ({
      type: normalizeMusicType(theme.type) as string,
      title: theme.song?.title ?? 'Unknown Title',
      id: theme.id,
    })),
    musicResolutions:
      themesData.flatMap((theme) =>
        (theme.entries || []).flatMap((entry) =>
          (entry.videos || []).map((video) => ({
            songId: video.id,
            musicVersionId: entry.id,

            resolution: String(video.resolution),
            // El audio es un archivo propio (`video.audio.basename`, .ogg): usar
            // el basename del vídeo apuntaba a un 404.
            audioUrl: generateAudioUrl(video.audio?.basename) || '',
            videoUrl: generateVideoUrl(video.basename) || '',
          }))
        )
      ) ?? [],

    musicVersions:
      themesData.flatMap((theme) =>
        (theme.entries || []).map((entry) => ({
          musicId: theme.id,
          version: entry.version,
          versionId: entry.id,
        }))
      ) ?? [],
    musicArtists: themesData.flatMap((theme) =>
      theme.song?.performances.map((performance) => ({
        musicId: theme.id,
        artistName: performance.artist?.name || 'Unknown Artist',
      }))
    ),
  }
  console.log(
    `Processed ${animeThemesResult.musics.length} musics for anime ID: ${anime_id}`
  )
  return animeThemesResult
}
