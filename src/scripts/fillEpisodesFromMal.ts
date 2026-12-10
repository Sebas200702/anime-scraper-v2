/**
 * Rellena las listas de episodios que faltan con el **número de episodios** que
 * publica MAL.
 *
 * MAL no tiene tabla de episodios: su ficha y su API solo dan la **cantidad**
 * (`num_episodes`). Para los animes sin lista (Kitsu no los tiene: 9.047 no
 * existen en Kitsu y 1.565 no publican episodios) sí se puede reconstruir el
 * listado con sus números: la fila existe, el número es real y el título se
 * deja como marcador (`Episode N`) porque no hay fuente para el título.
 *
 * Idempotente: solo crea los números que faltan.
 *
 * Uso:
 *   bun run episodes:fill-from-mal
 *   bun run episodes:fill-from-mal --mal-id 1,5,20
 *   bun run episodes:fill-from-mal --from-table backfill.my_ids
 *
 * Filtros (opcionales, se combinan con AND): `--mal-id <lista>` (ids MAL
 * separados por coma) y `--from-table <schema.tabla>` (columna `anime_id`).
 * Con filtro, tanto los marcadores como la normalización de títulos solo
 * tocan esos animes; sin filtro se mantiene el comportamiento global.
 */
import { db } from '../libs/db.js'

export const USAGE =
  'uso: fillEpisodesFromMal [--mal-id <id,id,...>] [--from-table <schema.tabla>]'

export interface FillFilters {
  malIds?: number[]
  fromTable?: string
}

const TABLE_REF = /^([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/

/** Lee `--mal-id` y `--from-table`; lanza con el uso ante un valor inválido. */
export const parseFillArgs = (argv: string[]): FillFilters => {
  const filters: FillFilters = {}
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag !== '--mal-id' && flag !== '--from-table') {
      throw new Error(`argumento desconocido: ${flag}\n${USAGE}`)
    }
    const value = argv[++i]
    if (!value) throw new Error(`${flag} requiere un valor\n${USAGE}`)
    if (flag === '--mal-id') {
      const ids = value.split(',').map((part) => part.trim())
      if (ids.some((id) => !/^\d+$/.test(id) || Number(id) <= 0)) {
        throw new Error(`--mal-id inválido: ${value}\n${USAGE}`)
      }
      filters.malIds = [...new Set(ids.map(Number))]
    } else {
      if (!TABLE_REF.test(value)) {
        throw new Error(`--from-table inválido: ${value}\n${USAGE}`)
      }
      filters.fromTable = value
    }
  }
  return filters
}

/**
 * Condición SQL sobre una columna de id MAL (`''` sin filtros). Solo emite
 * enteros validados e identificadores citados: sin inyección posible.
 */
export const filterCondition = (
  column: string,
  { malIds, fromTable }: FillFilters
): string => {
  const parts: string[] = []
  if (malIds?.length) parts.push(`${column} IN (${malIds.join(', ')})`)
  if (fromTable) {
    const [, schema, table] = TABLE_REF.exec(fromTable)!
    parts.push(`${column} IN (SELECT anime_id FROM "${schema}"."${table}")`)
  }
  return parts.join(' AND ')
}

export const targetsSql = (filters: FillFilters): string => {
  const extra = filterCondition('a.mal_id', filters)
  return `
      SELECT a.mal_id, a.episodes, (
        SELECT count(*) FROM episode e WHERE e.anime_id = a.mal_id
      ) AS current
      FROM anime a
      WHERE a.episodes IS NOT NULL AND a.episodes > 0
        AND (SELECT count(*) FROM episode e WHERE e.anime_id = a.mal_id) < a.episodes
        ${extra ? `AND ${extra}` : ''}
      ORDER BY a.mal_id
    `
}

export const normalizeTitlesSql = (filters: FillFilters): string => {
  const extra = filterCondition('anime_id', filters)
  return `
    UPDATE episode
    SET title = 'Episode ' || lpad(number::text, 2, '0')
    WHERE (title = '' OR title LIKE 'Episode %')
      ${extra ? `AND ${extra}` : ''}
  `
}

const main = async () => {
  const filters = parseFillArgs(process.argv.slice(2))
  const targets = (await db.execute(targetsSql(filters))).rows as unknown as {
    mal_id: number
    episodes: number
    current: number
  }[]

  console.log(
    `animes con lista incompleta: ${targets.length} ` +
      `(faltan ${targets.reduce((n, t) => n + (t.episodes - t.current), 0)} episodios)`
  )

  let created = 0
  for (let i = 0; i < targets.length; i += 200) {
    const batch = targets.slice(i, i + 200)
    // Valores en línea: enteros y un título propio (sin inyección posible).
    const values: string[] = []
    for (const target of batch) {
      for (let n = target.current + 1; n <= target.episodes; n++) {
        values.push(`(${target.mal_id}::int, ${n}::int, 'Episode ${n}'::text)`)
      }
    }
    if (values.length === 0) continue
    const res = await db.execute(`
      INSERT INTO episode (anime_id, number, title)
      SELECT v.anime_id, v.number, v.title
      FROM (VALUES ${values.join(', ')}) AS v(anime_id, number, title)
      ON CONFLICT (anime_id, number) DO NOTHING
    `)
    created += res.rowCount ?? 0
  }

  // Unifica el nombre de los episodios sin título real: Kitsu deja 193.576 con
  // el título vacío y usa "Episode 01" como nombre por defecto; el relleno
  // desde MAL usaba "Episode 1". Todos siguen la convención "Episode NN".
  const normalized = await db.execute(normalizeTitlesSql(filters))

  const counts = await db.execute(`
    SELECT
      (SELECT count(*) FROM episode) AS episodios,
      (SELECT count(DISTINCT anime_id) FROM episode) AS animes
  `)
  console.log(
    `✓ ${created} episodios creados · ${normalized.rowCount ?? 0} títulos ` +
      `unificados · ` +
      JSON.stringify(counts.rows[0] as Record<string, number>)
  )
  process.exit(0)
}

if (import.meta.main) await main()
