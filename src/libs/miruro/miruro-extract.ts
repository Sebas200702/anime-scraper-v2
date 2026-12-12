import { MiruroParseError } from './miruro-error.js'
import { parseMiruroHydration, parseMiruroLiteral } from './miruro-literal.js'

const CHUNK_BODY_RE = /^__sveltekit_[a-z0-9]+\.resolve\((\d+),\s*\(\)\s*=>\s*/

/** SvelteKit's global is a per-build hash (`__sveltekit_<hash>`), never fixed. */
const SVELTEKIT_RESOLVE_PREFIX_RE = /^__sveltekit_[a-z0-9]+\.resolve\(/

/** Los payloads pueden venir en forma uneval: `(function(params){...}(args))`. */
const UNEVAL_PAYLOAD_RE =
  /^\(function\((?:[A-Za-z_$][A-Za-z0-9_$]*,)*[A-Za-z_$][A-Za-z0-9_$]*\)\{/

/**
 * Extrae los chunks devalue del SSR de una página de Miruro
 * (`<script>__sveltekit_jjd15k.resolve(N, () => payload)</script>`) y
 * devuelve chunk id → valor ya parseado.
 *
 * Los ids no tienen orden garantizado en el documento (verificado en las
 * fixtures: una página los emite 3,2,1,5,4,6 y otra 2,4,3,5,1,6) y el
 * significado de cada chunk se determina por su contenido, nunca por el id.
 * Un HTML sin chunks devuelve una Map vacía: es responsabilidad de los
 * parsers de nivel alto (`parseAnimeInfo`/`parseEpisodes`) fallar en voz
 * alta para que "0 items" jamás pase silencioso. Un payload que no sea
 * literal puro ni forma uneval (código ejecutable) lanza MiruroParseError
 * sin evaluarlo.
 */
export const extractChunks = (html: string): Map<number, unknown> => {
  const chunks = new Map<number, unknown>()
  // Regex local: el flag `g` es stateful y un throw en el loop dejaría el
  // `lastIndex` apuntando a mitad del HTML para la próxima llamada.
  const scriptRe = /<script\b[^>]*>([\s\S]*?)<\/script>/g
  for (;;) {
    const script = scriptRe.exec(html)
    if (script === null) return chunks
    const body = (script[1] ?? '').trim()
    if (!SVELTEKIT_RESOLVE_PREFIX_RE.test(body)) continue
    const header = CHUNK_BODY_RE.exec(body)
    if (header === null) continue
    const idText = header[1]
    if (idText === undefined) continue
    const id = Number(idText)
    if (!body.endsWith(')')) {
      throw new MiruroParseError(
        `chunk ${id}: el cuerpo del script no termina en ')'`
      )
    }
    const payload = body.slice(header[0].length, body.length - 1)
    let value: unknown
    try {
      // El dispatch por prefijo es seguro: un literal estricto jamás arranca
      // con `(function(`; la forma uneval se interpreta sin eval (T8-ext).
      value = UNEVAL_PAYLOAD_RE.test(payload)
        ? parseMiruroHydration(payload)
        : parseMiruroLiteral(payload)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new MiruroParseError(`chunk ${id}: ${reason}`)
    }
    if (chunks.has(id)) {
      throw new MiruroParseError(`chunk ${id}: id duplicado en el SSR`)
    }
    chunks.set(id, value)
  }
}

/**
 * Cierra el bracket de apertura `open` (el `[` inicial de un literal)
 * respetando strings y escapes. El payload de hydratación es serialización
 * devalue (literal puro / forma uneval, sin regex ni templates), así que con
 * strings basta.
 */
export const findLiteralEnd = (html: string, open: number): number => {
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
 * Extrae los payloads `data` de las entradas inline del bloque de hydratación
 * SvelteKit (`kit.start(app, element, { node_ids: [...], data: [...] })`).
 *
 * Cada entrada es `{type:"data", data, uses}` y llega como literal puro O en
 * forma uneval de devalue@4.3.x (verificado en /discover y /search). Las
 * entradas `skip` (placeholders de chunks deferidos `resolve()`) no traen
 * datos y se omiten: sus valores viven en los chunks `.resolve`, no acá. Los
 * marcadores `__sveltekit_jjd15k.defer(N)` dentro de un payload quedan como
 * sentinel `{defer:N}`: el valor real lo aporta el chunk `N` que el parser
 * de nivel alto ya tiene en la unión. Un HTML sin `kit.start` devuelve una
 * lista vacía (el error de "sin datos" es de los parsers de nivel alto).
 */
export const extractMiruroInlinePayloads = (
  html: string
): readonly unknown[] => {
  const kitStart = html.indexOf('kit.start(app, element, {')
  if (kitStart === -1) return []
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
    parsed = parseMiruroHydration(literal)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new MiruroParseError(`array de hydratación: ${reason}`)
  }
  if (!Array.isArray(parsed)) {
    throw new MiruroParseError('el payload de hydratación no es un array')
  }
  const payloads: unknown[] = []
  for (const entry of parsed) {
    if (
      entry !== null &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      (entry as Record<string, unknown>).type === 'data'
    ) {
      payloads.push((entry as Record<string, unknown>).data)
    }
  }
  return payloads
}
