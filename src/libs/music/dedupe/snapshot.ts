import { sql } from 'drizzle-orm'
import type { Executor } from './merge.js'

export const SNAPSHOT_TABLE = 'ingest.music_dedupe_before'

const CHILD_TABLES = [
  'anime_music',
  'music_artist',
  'music_media',
  'music_stream',
  'music_version',
] as const

/**
 * Guarda como jsonb las filas de `music` y sus hijos antes de fusionar.
 * Falla si la tabla ya existe: nunca pisa un snapshot anterior.
 */
export const writeSnapshot = async (
  tx: Executor,
  musicIds: number[]
): Promise<void> => {
  const found = await tx.execute(
    sql`SELECT to_regclass(${SNAPSHOT_TABLE}) IS NOT NULL AS exists`
  )
  if ((found.rows[0] as { exists: boolean } | undefined)?.exists) {
    throw new Error(`${SNAPSHOT_TABLE} already exists; refusing to overwrite`)
  }
  await tx.execute(
    sql.raw(
      `CREATE TABLE ${SNAPSHOT_TABLE} (tbl text NOT NULL, row jsonb NOT NULL)`
    )
  )
  const ids = JSON.stringify(musicIds)
  const idList = sql`(SELECT jsonb_array_elements_text(${ids}::jsonb)::int)`
  await tx.execute(sql`
    INSERT INTO ${sql.raw(SNAPSHOT_TABLE)} (tbl, row)
    SELECT 'music', to_jsonb(m) FROM music m WHERE m.id IN ${idList}`)
  for (const table of CHILD_TABLES) {
    await tx.execute(sql`
      INSERT INTO ${sql.raw(SNAPSHOT_TABLE)} (tbl, row)
      SELECT ${sql.raw(`'${table}'`)}, to_jsonb(c) FROM ${sql.raw(table)} c
      WHERE c.music_id IN ${idList}`)
  }
}
