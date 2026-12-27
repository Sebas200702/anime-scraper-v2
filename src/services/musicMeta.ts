import type { ScrapingTask } from 'types/index.js'
import { RateGate } from '../core/rateGate.js'
import { fetcher } from '../libs/fetcher.js'
import { appleCountry, lookupTracks } from '../libs/music/apple/lookup.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import type { ProxyTarget } from '../libs/transport.js'

/**
 * Metadatos de una canción en las tiendas, sin credenciales.
 *
 * - **Spotify (oEmbed)**: devuelve el título exacto de la pista y la carátura
 *   del álbum. No hace falta token y no tiene cuota estricta.
 * - **iTunes (lookup)**: devuelve álbum, artista, duración en ms, fecha de
 *   publicación y carátura, preguntando en la tienda del enlace de la canción.
 *
 * Sirve para completar el catálogo musical: hasta ahora solo teníamos el
 * título, el artista y el enlace; con esto la ficha de canción tiene álbum,
 * duración, fecha y portada.
 */

export interface MusicMetaPayload {
  musicId: number
  spotify: {
    title: string | null
    thumbnail: string | null
    author: string | null
  } | null
  itunes: {
    title: string | null
    artist: string | null
    album: string | null
    durationMs: number | null
    releaseDate: string | null
    artwork: string | null
    trackUrl: string | null
  } | null
}

/** Apple allows about 20 lookups a minute; shared by every worker. */
const APPLE_LIMITS = { perMinute: 20 }
const appleGate = new RateGate()

export const fetchMusicMeta = async (
  task: ScrapingTask,
  proxy?: ProxyTarget,
  gate: Pick<RateGate, 'acquire'> = appleGate
): Promise<MusicMetaPayload> => {
  const { musicId, spotifyId, appleId, appleUrl } = task.payload as {
    musicId?: number
    spotifyId?: string | null
    appleId?: string | null
    appleUrl?: string | null
  }
  if (!musicId) throw new SkippedTaskError('missing:musicId')
  if (!spotifyId && !appleId) throw new SkippedTaskError('missing:storeIds')

  let spotify: MusicMetaPayload['spotify'] = null
  let itunes: MusicMetaPayload['itunes'] = null

  if (spotifyId) {
    try {
      const data = await fetcher<{
        title?: string
        thumbnail_url?: string
        author_name?: string
      }>({
        url: `https://open.spotify.com/oembed?url=https://open.spotify.com/track/${encodeURIComponent(spotifyId)}`,
        method: 'GET',
        headers: { Accept: 'application/json' },
        agent: proxy,
        timeoutMs: 45_000,
      })
      spotify = {
        title: data?.title ?? null,
        thumbnail: data?.thumbnail_url ?? null,
        author: data?.author_name ?? null,
      }
    } catch {
      // La tienda puede fallar: la otra fuente sigue valiendo.
    }
  }

  let appleAnswered = false

  if (appleId) {
    try {
      const found = await lookupTracks(
        [{ appleId, country: appleCountry(appleUrl) }],
        async (url) => {
          await gate.acquire('itunes.apple.com', APPLE_LIMITS)
          return fetcher({
            url,
            method: 'GET',
            headers: { Accept: 'application/json' },
            agent: proxy,
            timeoutMs: 45_000,
            // A retry inside the fetcher would not take a slot.
            retry: { maxAttempts: 1 },
          })
        }
      )
      appleAnswered = true
      itunes = found.get(appleId) ?? null
    } catch {
      // idem
    }
  }

  // A miss is an answer: the task completes and waits for its refresh policy.
  if (!spotify && !appleAnswered) {
    throw new Error('musicMeta: ninguna tienda respondió')
  }

  return { musicId, spotify, itunes }
}
