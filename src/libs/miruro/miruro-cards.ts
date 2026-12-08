import { MiruroParseError } from './miruro-error.js'
import { parseMiruroLiteral } from './miruro-literal.js'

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

/**
 * Cierra el bracket de apertura `open` (el `[` inicial de un literal)
 * respetando strings y escapes. El payload de hydratación es serialización
 * devalue (literal puro, sin regex ni templates), así que con strings basta.
 */
const findLiteralEnd = (html: string, open: number): number => {
  let depth = 0
  let quote: string | null = null
  for (let i = open; i < html.length; i++) {
    const char = html[i] as string
    if (quote !== null) {
      if (char === '\\') {
        i += 1
        continue
      }
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '[' || char === '{') depth += 1
    else if (char === ']' || char === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  throw new MiruroParseError('el array de hydratación no cierra')
}

/**
 * Extrae el array `data: [...]` del bloque de hydratación SvelteKit
 * (`kit.start(app, element, { node_ids: [...], data: [...] })`) y devuelve
 * los payloads `data` de sus entradas `{type:"data", data, uses}`. Las
 * entradas `skip` (placeholders de chunks deferidos `resolve()`) no traen
 * datos y se omiten: sus valores viven en los chunks, no acá.
 */
const extractHydrationPayloads = (html: string): readonly unknown[] => {
  const kitStart = html.indexOf('kit.start(app, element, {')
  if (kitStart === -1) {
    throw new MiruroParseError('el SSR no trae bloque de hydratación (kit.start)')
  }
  const nodeIds = html.indexOf('node_ids: [', kitStart)
  if (nodeIds === -1) {
    throw new MiruroParseError('el bloque de hydratación no trae node_ids')
  }
  const DATA_KEY = 'data: ['
  const dataKey = html.indexOf(DATA_KEY, nodeIds)
  if (dataKey === -1) {
    throw new MiruroParseError('el bloque de hydratación no trae data: [...]')
  }
  const open = dataKey + DATA_KEY.length - 1
  const end = findLiteralEnd(html, open)
  const literal = html.slice(open, end + 1)
  let parsed: unknown
  try {
    parsed = parseMiruroLiteral(literal)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new MiruroParseError(`array de hydratación: ${reason}`)
  }
  if (!Array.isArray(parsed)) {
    throw new MiruroParseError('el payload de hydratación no es un array')
  }
  const payloads: unknown[] = []
  for (const entry of parsed) {
    const record = asRecord(entry)
    if (record !== null && record.type === 'data') payloads.push(record.data)
  }
  return payloads
}

const asCard = (value: unknown): MiruroCard | null => {
  const record = asRecord(value)
  if (record === null) return null
  // Los listados traen el anime plano ({id, external_ids, title}); los
  // cards de recomendados de otras páginas lo traen anidado ({anime:{...}}).
  const anime = asRecord(record.anime) ?? record
  const token = typeof anime.id === 'string' && anime.id !== '' ? anime.id : null
  const externalIds = asRecord(anime.external_ids)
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
  for (const payload of extractHydrationPayloads(html)) {
    // El payload puede ser un contenedor ({items:[...]}): recorrer en
    // profundidad para alcanzar cards a cualquier nivel (planas o anidadas
    // en {anime:{...}}).
    const stack: unknown[] = [payload]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined) continue
      const found = asCard(current)
      if (found !== null && !byToken.has(found.token)) byToken.set(found.token, found)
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
      'el payload de hydratación del listado no trae cards de títulos',
    )
  }
  return [...byToken.values()]
}
