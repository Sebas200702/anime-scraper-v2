import { CONFIG } from '../config/config.js'
import { fetcher } from '../libs/fetcher.js'
import { SkippedTaskError } from '../libs/skippedTaskError.js'
import type { ProxyTarget } from '../libs/transport.js'
import type { ScrapingTask } from '../types/index.js'

/**
 * Biografías de **todos** los personajes de un anime en un request:
 * `GET /v2/anime/{id}/characters?limit=500&fields=biography` (API oficial de
 * MAL). Cada `node.id` es el id de personaje de MAL, así que se escribe por
 * `character.mal_id` sin emparejar nombres. Se sigue `paging.next` por si el
 * anime supera el límite.
 */

export interface MalCharacterBiosPage {
  data?: { node?: { id?: number; biography?: string | null } }[]
  paging?: { next?: string }
}

export interface MalCharacterBiosRaw {
  animeId: number
  nodes: { id: number; biography: string | null }[]
}

interface Deps {
  clientId?: string
  get?: (url: string) => Promise<MalCharacterBiosPage>
}

const MAX_PAGES = 20

export const fetchMalCharacterBios = async (
  task: ScrapingTask,
  proxy?: ProxyTarget,
  deps: Deps = {}
): Promise<MalCharacterBiosRaw> => {
  const { animeId } = task.payload as { animeId?: number }
  if (!animeId) throw new SkippedTaskError('missing:animeId')
  const clientId = deps.clientId ?? CONFIG.MAL_CLIENT_ID
  if (!clientId) throw new SkippedTaskError('missing:MAL_CLIENT_ID')

  const get =
    deps.get ??
    ((url: string) =>
      fetcher<MalCharacterBiosPage>({
        url,
        method: 'GET',
        headers: { Accept: 'application/json', 'X-MAL-CLIENT-ID': clientId },
        agent: proxy,
        timeoutMs: 20_000,
      }))

  const nodes: MalCharacterBiosRaw['nodes'] = []
  let url: string | undefined =
    `${CONFIG.MAL_API_BASE}/anime/${animeId}/characters?limit=500&fields=biography`
  for (let i = 0; url && i < MAX_PAGES; i++) {
    const page: MalCharacterBiosPage = await get(url)
    for (const entry of page.data ?? []) {
      const id = entry.node?.id
      if (id) nodes.push({ id, biography: entry.node?.biography ?? null })
    }
    url = page.paging?.next
  }
  return { animeId, nodes }
}
