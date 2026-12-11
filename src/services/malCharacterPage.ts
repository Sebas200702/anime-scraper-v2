import type { ScrapingTask } from 'types/index.js'
import { CONFIG } from '../config/config.js'
import { fetcher } from '../libs/fetcher.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import type { ProxyTarget } from '../libs/transport.js'
import { hasCharacterAbout } from '../repositories/malCharacterPage.js'

/**
 * Ficha HTML de un personaje de MAL (`/character/{id}`): su biografía
 * (`about`). La API v2 no expone personajes y la ficha del anime solo trae el
 * nombre, el rol y el retrato.
 */
export type MalCharacterPageRaw =
  | { html: string; characterId: number; skipped?: undefined }
  | { characterId: number; skipped: true }

export const fetchMalCharacterPage = async (
  task: ScrapingTask,
  proxy?: ProxyTarget,
  deps: { hasAbout?: (id: number) => Promise<boolean> } = {}
): Promise<MalCharacterPageRaw> => {
  const { characterId } = task.payload as { characterId?: number }
  if (!characterId) throw new SkippedTaskError('missing:characterId')

  // Otra fuente (API de MAL) ya la rellenó: ni un request de HTML.
  if (await (deps.hasAbout ?? hasCharacterAbout)(characterId))
    return { characterId, skipped: true }

  const response = await fetcher<string>({
    url: `${CONFIG.MAL_WEB_BASE}/character/${characterId}`,
    method: 'GET',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    },
    agent: proxy,
    timeoutMs: 20_000,
    isJson: false,
  })

  if (typeof response !== 'string' || response.length < 500) {
    throw new Error('MAL: respuesta HTML vacía o inesperada')
  }
  return { html: response, characterId }
}
