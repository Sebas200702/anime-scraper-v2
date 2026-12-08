import { MiruroParseError } from './miruro-error.js'
import { parseMiruroLiteral } from './miruro-literal.js'

const CHUNK_BODY_RE = /^__sveltekit_jjd15k\.resolve\((\d+),\s*\(\)\s*=>\s*/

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
 * literal puro (código ejecutable) lanza MiruroParseError sin evaluarlo.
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
    if (!body.startsWith('__sveltekit_jjd15k.resolve(')) continue
    const header = CHUNK_BODY_RE.exec(body)
    if (header === null) continue
    const idText = header[1]
    if (idText === undefined) continue
    const id = Number(idText)
    if (!body.endsWith(')')) {
      throw new MiruroParseError(
        `chunk ${id}: el cuerpo del script no termina en ')'`,
      )
    }
    const payload = body.slice(header[0].length, body.length - 1)
    let value: unknown
    try {
      value = parseMiruroLiteral(payload)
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
