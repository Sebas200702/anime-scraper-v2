import { FetchError } from '../libs/fetcher.js'
import type { ProxyTarget } from '../libs/transport.js'
import type { ScrapingTask } from '../types/index.js'

/** Candidatos de una respuesta de búsqueda (Kitsu: `id`; TVDB: `tvdb_id`). */
const extractCandidates = (json: any): any[] =>
  Array.isArray(json?.data) ? json.data : []

const candidateId = (candidate: any): string | number | null =>
  candidate?.tvdb_id ?? candidate?.id ?? null

/** Candidatos que se verifican por estrategia (cada verificación es 1 request). */
const MAX_VERIFIED_CANDIDATES = 3

export const mapWithRetry = async (
  payload: ScrapingTask['payload'],
  mappingFunction: (searchParams: any, agent: any) => Promise<{ json: any }>,
  rateLimiter: (() => Promise<void>) | null,
  agent: ProxyTarget,
  /**
   * Tope de estrategias a probar. `mapWithRetry` genera hasta 9 (título/año,
   * inglés, japonés y 3 sinónimos, con y sin año); en backfill se acota para no
   * gastar 9 requests por título sin coincidencia.
   */
  maxStrategies: number,
  /**
   * Verificación MAL-keyed de un candidato. Un hit de búsqueda por título solo
   * se acepta si esto devuelve `true`: guardar el primer resultado sin
   * verificar fue lo que dejó 8.085 `kitsu_id` ajenos.
   */
  verify: (candidate: any) => Promise<boolean>
) => {
  const { title, title_english, title_japanese, year, type, title_synonyms } =
    payload as {
      title: string
      title_english?: string
      title_japanese?: string
      year?: number
      type?: string
      title_synonyms?: string[]
    }

  // Estrategias de búsqueda en orden de prioridad
  // Primero intenta todas con año, luego sin año
  const strategiesWithYear = [
    // Título original + año
    year ? { title, year } : null,
    // Título inglés + año (si existe)
    title_english && year ? { title: title_english, year } : null,
    // Título japonés + año (si existe)
    title_japanese && year ? { title: title_japanese, year } : null,
    // Sinónimos + año (probar primeros 3)
    ...(title_synonyms && Array.isArray(title_synonyms) && year
      ? title_synonyms.slice(0, 3).map((syn) => ({ title: syn, year }))
      : []),
  ].filter(Boolean)

  const strategiesWithoutYear = [
    // Título original (sin año)
    { title },
    // Título inglés (si existe)
    title_english ? { title: title_english } : null,
    // Título japonés (si existe)
    title_japanese ? { title: title_japanese } : null,
    // Sinónimos sin año (probar primeros 3)
    ...(title_synonyms && Array.isArray(title_synonyms)
      ? title_synonyms.slice(0, 3).map((syn) => ({ title: syn }))
      : []),
  ].filter(Boolean)

  // Primero intentar con año, luego sin año
  const strategies = [...strategiesWithYear, ...strategiesWithoutYear].slice(
    0,
    maxStrategies
  )

  for (let attempt = 0; attempt < strategies.length; attempt++) {
    const searchParams = strategies[attempt]

    try {
      // Respetar rate limit
      if (rateLimiter) {
        await rateLimiter()
      }

      const { json } = await mappingFunction(searchParams, agent)
      for (const candidate of extractCandidates(json).slice(
        0,
        MAX_VERIFIED_CANDIDATES
      )) {
        const id = candidateId(candidate)
        if (!id) continue
        if (!(await verify(candidate))) {
          console.log(`⚠ Unverified candidate ${id} for "${title}" rejected`)
          continue
        }
        console.log(
          `✓ Found verified ID ${id} for "${title}" (strategy ${
            attempt + 1
          }: ${JSON.stringify(searchParams)})`
        )
        return id
      }

      // Mostrar cuántos resultados se obtuvieron pero no coincidieron
      const resultCount =
        json.data?.length || json.data?.Page?.media?.length || 0
      console.log(
        `⚠ No match for "${title}" on attempt ${attempt + 1}/${
          strategies.length
        } (${resultCount} results, none verified)`
      )
    } catch (error: any) {
      console.error(
        `✗ Attempt ${attempt + 1}/${strategies.length} failed for "${title}": ${
          error.message
        }`
      )

      // El fetcher ya reintenta por su cuenta (respetando Retry-After); aquí
      // solo se espacia el paso a la siguiente estrategia de búsqueda según la
      // causa: rate limit espera de más, un 404 sin coincidencia no espera.
      if (error instanceof FetchError && error.kind === 'rate_limit') {
        const waitTime = 5000 * (attempt + 1) // 5s, 10s, 15s, etc.
        console.log(`⏳ Rate limit hit, waiting ${waitTime / 1000}s...`)
        await new Promise((resolve) => setTimeout(resolve, waitTime))
      } else if (!(error instanceof FetchError && error.kind === 'not_found')) {
        // Para otros errores, esperar menos
        await new Promise((resolve) => setTimeout(resolve, 2000))
      }
    }
  }

  console.log(
    `✗ No match found for "${title}" after ${strategies.length} attempts`
  )
  return null
}
