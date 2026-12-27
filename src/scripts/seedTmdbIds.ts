/**
 * Mapea MAL → TMDB.
 *
 * Dos vías, ambas verificables:
 * 1. **`remote_ids` de TVDB**: si la serie de TVDB tiene el id de TMDB
 *    (tipo 12, "TheMovieDB.com"), el mapeo es **exacto** y gratis. Cubrimos
 *    7.031 animes con id de TVDB.
 * 2. **Búsqueda de TMDB** por título (+año) para el resto, con verificación
 *    estricta: el título normalizado debe coincidir y el año ser el mismo o
 *    ±1. Si hay varios candidatos válidos, se descarta (ambiguo).
 *
 * Uso: bun run tmdb:seed-ids [--mal-id 1,2 | --ids-file f] [--limit N]
 *   [--skip-tvdb] [--concurrency N] [--dry --out ids.json [--overlay f]]
 *
 * Nunca pisa un `tmdb_id` guardado. `--dry` deja los pares en `--out`.
 */
import { writeFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { confirmRemoteTmdbIds } from '../libs/artworkGate/confirmPairs.js'
import { artworkGate } from '../libs/artworkGate/index.js'
import {
  tmdbRemoteId,
  tvdbExtendedUrl,
} from '../libs/artworkGate/remoteTmdb.js'
import { db } from '../libs/db.js'
import {
  createJsonStore,
  createProcessedSet,
} from '../libs/images/anizip/state.js'
import { parseRefillArgs } from '../libs/images/artworkRefill/args.js'
import { fetchBackoff, retry429 } from '../libs/images/artworkRefill/backoff.js'
import {
  confirmSeed,
  readRemovedIds,
} from '../libs/images/artworkRefill/confirmSeed.js'
import { externalIds, onlyIds } from '../libs/images/artworkRefill/idsSql.js'
import { pickTmdbId } from '../libs/images/artworkRefill/strictTmdb.js'
import { authenticate } from '../libs/tvdb.js'
import { hasTmdbKey, searchTmdbSeries } from '../services/tmdb.js'

interface Target {
  mal_id: number
  title: string
  title_english: string | null
  year: number | null
  type: string | null
  tvdb_id: number | null
}

type Pair = { animeId: number; tmdbId: number }

/** Solo rellena huecos: un `tmdb_id` guardado no se toca. */
const save = async (batch: Pair[]) => {
  if (batch.length === 0) return
  await db.execute(sql`
    INSERT INTO anime_external_ids (anime_id, tmdb_id, created_at, updated_at)
    SELECT v.anime_id, v.tmdb_id, now(), now()
    FROM (VALUES ${sql.join(
      batch.map((p) => sql`(${p.animeId}::int, ${p.tmdbId}::int)`),
      sql`, `
    )}) AS v(anime_id, tmdb_id)
    ON CONFLICT (anime_id) DO UPDATE
    SET tmdb_id = excluded.tmdb_id, updated_at = now()
    WHERE anime_external_ids.tmdb_id IS NULL
  `)
}

const main = async () => {
  const args = parseRefillArgs(process.argv.slice(2))
  if (!hasTmdbKey()) {
    console.log('· sin TMDB_API_KEY: no se puede confirmar ni buscar')
    process.exit(0)
  }
  const rows = (
    await db.execute(sql`
      SELECT a.mal_id, a.title, a.title_english, a.year, a.type, x.tvdb_id
      FROM anime a
      JOIN ${externalIds(args.overlay)} x ON x.anime_id = a.mal_id
      WHERE x.tmdb_id IS NULL AND ${onlyIds('a.mal_id', args.malIds)}
      ORDER BY a.members DESC NULLS LAST, a.mal_id
    `)
  ).rows as unknown as Target[]
  if (args.malIds.length > 0) {
    const order = new Map(args.malIds.map((id, i) => [id, i]))
    rows.sort((a, b) => (order.get(a.mal_id) ?? 0) - (order.get(b.mal_id) ?? 0))
  }
  // Lo ya buscado sin resultado no se repite al reanudar.
  const searched = await createProcessedSet(
    createJsonStore('.cache/images/seed-tmdb')
  )
  const targets = rows
    .filter((row) => !searched.has(String(row.mal_id)))
    .slice(0, args.limit)
  const deadline = Date.now() + (args.minutes ?? Infinity) * 60_000
  console.log(`buscando id de TMDB para ${targets.length} animes…`)
  const removed = await readRemovedIds()
  await artworkGate.prime(targets.map((row) => row.mal_id))

  const all: Pair[] = []
  const done = new Set<number>()
  let pending: Pair[] = []
  const add = (pair: Pair) => {
    all.push(pair)
    pending.push(pair)
    done.add(pair.animeId)
  }
  const flush = async () => {
    const batch = pending
    pending = []
    if (!args.dry) {
      await save(batch)
      await searched.save()
    } else if (args.out)
      await writeFile(
        args.out,
        JSON.stringify(all.map((p) => ({ malId: p.animeId, tmdbId: p.tmdbId })))
      )
  }

  // 1) Vía exacta: el id de TMDB dentro de los remote_ids de TVDB.
  //    (con `--skip-tvdb` se salta: la cuota de TVDB va justa).
  const withTvdb = args.skipTvdb ? [] : targets.filter((row) => row.tvdb_id)
  let unconfirmed = 0
  if (withTvdb.length > 0) {
    const token = await authenticate()
    await artworkGate.prime(withTvdb.map((row) => row.mal_id))
    const batchSize = args.concurrency || 2
    for (
      let i = 0;
      i < withTvdb.length && Date.now() < deadline;
      i += batchSize
    ) {
      await Promise.all(
        withTvdb.slice(i, i + batchSize).map(async (row) => {
          try {
            const response = await fetchBackoff(
              tvdbExtendedUrl(row.tvdb_id as number, row.type),
              { headers: { Authorization: `Bearer ${token}` } }
            )
            const json = (await response.json()) as {
              data?: {
                remoteIds?: { sourceName?: string; id?: string | number }[]
              }
            }
            const tmdbId = tmdbRemoteId(json.data?.remoteIds ?? [])
            if (!tmdbId || removed.has(`${row.mal_id}:tmdb:${tmdbId}`)) return
            const [pair] = await confirmRemoteTmdbIds(artworkGate, [
              { animeId: row.mal_id, tmdbId, type: row.type },
            ])
            if (pair) add(pair)
            else unconfirmed++
          } catch {
            // sin ficha o error: la búsqueda lo cubre
          }
        })
      )
      if (pending.length >= 50) await flush()
    }
    console.log(
      `✓ ${all.length} ids de TMDB sacados de los remote_ids de TVDB · ${unconfirmed} sin confirmar (no guardados)`
    )
  }

  // 2) Búsqueda por título para el resto.
  const rest = targets.filter((row) => !done.has(row.mal_id))
  let found = 0
  let ambiguous = 0
  let rejected = 0
  let errors = 0
  let cursor = 0
  const worker = async () => {
    while (cursor < rest.length && Date.now() < deadline) {
      const i = cursor++
      const row = rest[i]
      if (!row) continue
      try {
        const candidates = await retry429(() =>
          searchTmdbSeries(row.title_english || row.title, row.year)
        )
        const picked = pickTmdbId(candidates, row)
        const hit = picked.id && {
          malId: row.mal_id,
          provider: 'tmdb' as const,
          id: picked.id,
        }
        if (hit && !(await confirmSeed(artworkGate, removed, hit))) rejected++
        else if (picked.id) {
          add({ animeId: row.mal_id, tmdbId: picked.id })
          found++
        }
        if (picked.ambiguous) ambiguous++
        if (!args.dry) searched.add(String(row.mal_id))
      } catch {
        errors++
      }
      if (pending.length >= 50 || (i + 1) % 200 === 0) await flush()
      if ((i + 1) % 500 === 0) {
        console.log(
          `  … ${i + 1}/${rest.length} · ${found} con id · ${ambiguous} ambiguos · ${errors} errores`
        )
      }
    }
  }
  // La cuota de la clave se comparte con otras corridas: 4 en vuelo.
  await Promise.all(Array.from({ length: args.concurrency || 4 }, worker))
  await flush()

  console.log(`quedan ${rest.length - Math.min(cursor, rest.length)}`)
  console.log(
    `✓ ${found} ids por búsqueda · ${ambiguous} ambiguos · ${rejected} rechazados · ${errors} errores · ` +
      `${all.length} en total${args.dry ? ' (DRY RUN, sin escribir)' : ''}`
  )
  process.exit(0)
}

await main()
