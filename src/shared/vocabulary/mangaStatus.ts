import { MANGA_STATUS_ALIASES, type MangaStatus } from './constants.js'

/**
 * `manga.status` canónico. Los enums de AniList (`RELEASING`, `FINISHED`,
 * `CANCELLED`…) se llevan al vocabulario de MAL ya guardado. Nulo/vacío → null
 * (el upsert conserva lo que había); un valor desconocido se conserva en
 * minúsculas para no perder el dato.
 */
export const normalizeMangaStatus = (
  status: string | null | undefined
): MangaStatus | string | null => {
  const key = (status ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (!key) return null
  return MANGA_STATUS_ALIASES[key] ?? key
}
