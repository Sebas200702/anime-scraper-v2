/**
 * Siembra el id de TVDB de los animes que aún no lo tienen.
 *
 * La búsqueda de TVDB (`/v4/search`) devuelve candidatos con `name`, `year`,
 * `type` y `aliases`, pero **no** el id de MAL, así que el emparejamiento se
 * verifica con tres filtros conservadores:
 *
 *   1. el tipo (serie/movie según el tipo de MAL),
 *   2. el año, conocido en ambos lados y a ±1,
 *   3. un nombre o alias normalizado **igual** a uno de nuestros títulos
 *      (title, title_english, title_japanese); contenerlo no basta.
 *
 * Si varios candidatos pasan los tres filtros, se descarta (ambiguo), salvo
 * que solo uno tenga el año exacto: es
 * preferible quedarse sin banner a colgar la imagen de otra serie.
 *
 * Solo rellena huecos: el upsert usa COALESCE, así que un `tvdb_id` ya guardado
 * (resuelto por MAL id) nunca se sobrescribe con una coincidencia por título.
 *
 * Uso: bun run tvdb:seed-ids
 */
import { db } from '../libs/db.js'
import { authenticate } from '../libs/tvdb.js'
import { animeMappingRepository } from '../repositories/animeMapping.js'
import {
  type TvdbCandidate as Candidate,
  type TvdbCandidateRow,
  pickTvdbId,
} from '../shared/tvdbCandidate.js'

const TVDB_BASE = 'https://api4.thetvdb.com/v4'

const search = async (token: string, query: string): Promise<Candidate[]> => {
  // Sin filtro de tipo: las películas de MAL están en TVDB como `movie` y las
  // series como `series`; el filtro se aplica al comparar.
  const url = `${TVDB_BASE}/search?query=${encodeURIComponent(query)}&limit=10`
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) return []
  const json = (await res.json()) as { data?: Candidate[] }
  return json.data ?? []
}

const main = async () => {
  const token = await authenticate()
  const rows = (
    await db.execute(`
      SELECT a.mal_id, a.title, a.title_english, a.title_japanese, a.year,
        a.type
      FROM anime a
      LEFT JOIN anime_external_ids x ON x.anime_id = a.mal_id
      WHERE x.tvdb_id IS NULL
      ORDER BY a.mal_id
    `)
  ).rows as unknown as (TvdbCandidateRow & { mal_id: number })[]

  console.log(`buscando id de TVDB para ${rows.length} animes…`)

  let found = 0
  let ambiguous = 0
  let errors = 0
  const pending: { malId: number; tvdbId: number }[] = []

  // La búsqueda va en paralelo (TVDB aguanta ~16 req/s con la clave) pero sin
  // pasarse: 6 en vuelo.
  const CONCURRENCY = 6
  let cursor = 0
  const worker = async () => {
    while (cursor < rows.length) {
      const index = cursor++
      const row = rows[index]
      if (!row) continue
      const query = row.title_english || row.title
      try {
        const picked = pickTvdbId(await search(token, query), row)
        if (picked.tvdbId) {
          pending.push({ malId: row.mal_id, tvdbId: picked.tvdbId })
          found++
        }
        if (picked.ambiguous) ambiguous++
      } catch {
        errors++
      }
      if ((index + 1) % 1000 === 0) {
        console.log(
          `  … ${index + 1}/${rows.length} · ${found} con id · ${ambiguous} ambiguos · ${errors} errores`
        )
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))

  for (let i = 0; i < pending.length; i += 1000) {
    const batch = pending.slice(i, i + 1000)
    await animeMappingRepository.seedTvdbIdsBatch(batch)
  }

  const total = await db.execute(
    'SELECT count(*)::int AS n FROM anime_external_ids WHERE tvdb_id IS NOT NULL'
  )
  console.log(
    `✓ ${found} ids asignados · ${ambiguous} ambiguos descartados · ${errors} errores · ` +
      `total con tvdb_id: ${(total.rows[0] as { n: number }).n}`
  )
  process.exit(0)
}

await main()
