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
 * Uso: bun run tvdb:seed-ids [--mal-id 1,2 | --ids-file f] [--limit N]
 *   [--concurrency N] [--dry --out ids.json]
 *
 * Recorre los animes por `members` (o en el orden de la lista dada). `--dry`
 * no escribe en la base: deja los ids hallados en `--out`.
 */
import { writeFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import { parseRefillArgs } from '../libs/images/artworkRefill/args.js'
import { fetchBackoff } from '../libs/images/artworkRefill/backoff.js'
import { onlyIds } from '../libs/images/artworkRefill/idsSql.js'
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
  const res = await fetchBackoff(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`TVDB search: HTTP ${res.status}`)
  const json = (await res.json()) as { data?: Candidate[] }
  return json.data ?? []
}

const main = async () => {
  const args = parseRefillArgs(process.argv.slice(2))
  const token = await authenticate()
  const rows = (
    await db.execute(sql`
      SELECT a.mal_id, a.title, a.title_english, a.title_japanese, a.year,
        a.type
      FROM anime a
      LEFT JOIN anime_external_ids x ON x.anime_id = a.mal_id
      WHERE x.tvdb_id IS NULL AND ${onlyIds('a.mal_id', args.malIds)}
      ORDER BY a.members DESC NULLS LAST, a.mal_id
    `)
  ).rows as unknown as (TvdbCandidateRow & { mal_id: number })[]
  if (args.malIds.length > 0) {
    const order = new Map(args.malIds.map((id, i) => [id, i]))
    rows.sort((a, b) => (order.get(a.mal_id) ?? 0) - (order.get(b.mal_id) ?? 0))
  }
  const targets = rows.slice(0, args.limit)

  console.log(`buscando id de TVDB para ${targets.length} animes…`)

  let found = 0
  let ambiguous = 0
  let errors = 0
  const all: { malId: number; tvdbId: number }[] = []
  let pending: typeof all = []
  // Se guarda por tandas: cortar la corrida no pierde lo ya buscado.
  const flush = async () => {
    const batch = pending
    pending = []
    if (args.dry) {
      if (args.out) await writeFile(args.out, JSON.stringify(all))
    } else await animeMappingRepository.seedTvdbIdsBatch(batch)
  }

  let cursor = 0
  const worker = async () => {
    while (cursor < targets.length) {
      const index = cursor++
      const row = targets[index]
      if (!row) continue
      const query = row.title_english || row.title
      try {
        const picked = pickTvdbId(await search(token, query), row)
        if (picked.tvdbId) {
          const hit = { malId: row.mal_id, tvdbId: picked.tvdbId }
          all.push(hit)
          pending.push(hit)
          found++
        }
        if (picked.ambiguous) ambiguous++
      } catch {
        errors++
      }
      if (pending.length >= 200) await flush()
      if ((index + 1) % 1000 === 0) {
        console.log(
          `  … ${index + 1}/${targets.length} · ${found} con id · ${ambiguous} ambiguos · ${errors} errores`
        )
      }
    }
  }
  // La cuota de la clave se comparte con otras corridas: 2 en vuelo.
  await Promise.all(Array.from({ length: args.concurrency || 2 }, worker))
  await flush()

  console.log(
    `✓ ${found} ids ${args.dry ? 'hallados (DRY RUN, sin escribir)' : 'asignados'} · ` +
      `${ambiguous} ambiguos descartados · ${errors} errores`
  )
  process.exit(0)
}

await main()
