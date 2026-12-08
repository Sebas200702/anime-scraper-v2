import { MiruroParseError } from './miruro-error.js'
import { extractMiruroInlinePayloads } from './miruro-extract.js'

/**
 * Card de un listado de Miruro: identidad mínima para mintear
 * `/info/<token>/<slug>` (S2). El `slug` sale de
 * `external_ids.animeschedule[0]` (regla verificada en las fixtures); las
 * cards que no lo traen quedan con `slug: null` para que el llamador las
 * reporte — el extractor nunca las descarta en silencio.
 */
export interface MiruroCard {
  readonly token: string
  readonly slug: string | null
  readonly titleRomaji: string | null
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const asCard = (value: unknown): MiruroCard | null => {
  const record = asRecord(value)
  if (record === null) return null
  // Los listados traen el anime plano ({id, external_ids, title}); los
  // cards de recomendados de otras páginas lo traen anidado ({anime:{...}});
  // los spotlights de /discover lo traen en camelCase ({externalIds, ...}).
  const anime = asRecord(record.anime) ?? record
  const token =
    typeof anime.id === 'string' && anime.id !== '' ? anime.id : null
  const externalIds =
    asRecord(anime.external_ids) ?? asRecord(anime.externalIds)
  const title = asRecord(anime.title)
  if (token === null || externalIds === null || title === null) return null
  const schedule = externalIds.animeschedule
  return {
    token,
    slug:
      Array.isArray(schedule) && typeof schedule[0] === 'string'
        ? schedule[0]
        : null,
    titleRomaji: typeof title.romaji === 'string' ? title.romaji : null,
  }
}

/**
 * Extrae las cards de una página de listado de Miruro (`/trending`,
 * `/discover`, …) desde el payload de hydratación del SSR. Deduplica por
 * `token` (primera aparición gana). Lanza MiruroParseError si el SSR no trae
 * hydratación o si no trae ninguna card — "0 items" en una página de
 * catálogo es un cambio de forma o una anomalía, nunca un silencio (S7).
 */
export const extractMiruroCards = (html: string): readonly MiruroCard[] => {
  const byToken = new Map<string, MiruroCard>()
  for (const payload of extractMiruroInlinePayloads(html)) {
    // El payload puede ser un contenedor ({items:[...]}): recorrer en
    // profundidad para alcanzar cards a cualquier nivel (planas o anidadas
    // en {anime:{...}}).
    const stack: unknown[] = [payload]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined) continue
      const found = asCard(current)
      if (found !== null && !byToken.has(found.token))
        byToken.set(found.token, found)
      const record = asRecord(current)
      if (record !== null) {
        for (const child of Object.values(record)) stack.push(child)
      } else if (Array.isArray(current)) {
        for (const child of current) stack.push(child)
      }
    }
  }
  if (byToken.size === 0) {
    throw new MiruroParseError(
      'el payload de hydratación del listado no trae cards de títulos'
    )
  }
  return [...byToken.values()]
}
