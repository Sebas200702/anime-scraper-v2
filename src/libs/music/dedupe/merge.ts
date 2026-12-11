import { type SQL, sql } from 'drizzle-orm'
import { type StreamLink, isBetterStream } from './streams.js'
import type { MergeCounts, MergeGroup } from './types.js'

/** Lo mínimo que usamos de `db`/`tx`: ejecutar SQL. */
export interface Executor {
  execute: (query: SQL) => Promise<{ rows: unknown[]; rowCount: number | null }>
}

const count = (res: { rowCount: number | null }): number => res.rowCount ?? 0

/**
 * `music_stream` es único por (music_id, provider): por proveedor se queda el
 * mejor enlace del grupo, copiándolo sobre la fila del sobreviviente.
 */
const keepBestStreams = async (
  tx: Executor,
  keep: number,
  dup: number
): Promise<void> => {
  const res = await tx.execute(sql`
    SELECT music_id, provider, url, external_id, country FROM music_stream
    WHERE music_id IN (${keep}, ${dup})`)
  const rows = res.rows as (StreamLink & { music_id: number })[]
  for (const better of rows.filter((r) => r.music_id === dup)) {
    const current = rows.find(
      (r) => r.music_id === keep && r.provider === better.provider
    )
    if (!current || !isBetterStream(better, current)) continue
    await tx.execute(sql`
      UPDATE music_stream SET url = ${better.url},
        external_id = ${better.external_id}, country = ${better.country}
      WHERE music_id = ${keep} AND provider = ${better.provider}`)
  }
}

/** Mueve los hijos de `dup` a `keep` sin crear filas repetidas. */
const moveChildren = async (
  tx: Executor,
  keep: number,
  dup: number
): Promise<Omit<MergeCounts, 'deleted'>> => {
  // PK (anime_id, music_id): si el sobreviviente ya enlaza el anime, se
  // completan episodes/sequence nulos en vez de duplicar.
  const anime_music = count(
    await tx.execute(sql`
      INSERT INTO anime_music (anime_id, music_id, episodes, sequence)
      SELECT anime_id, ${keep}, episodes, sequence FROM anime_music
      WHERE music_id = ${dup}
      ON CONFLICT (anime_id, music_id) DO UPDATE SET
        episodes = COALESCE(anime_music.episodes, EXCLUDED.episodes),
        sequence = COALESCE(anime_music.sequence, EXCLUDED.sequence)`)
  )
  await tx.execute(sql`DELETE FROM anime_music WHERE music_id = ${dup}`)
  const music_artist = count(
    await tx.execute(sql`
      INSERT INTO music_artist (music_id, artist_id)
      SELECT ${keep}, artist_id FROM music_artist WHERE music_id = ${dup}
      ON CONFLICT DO NOTHING`)
  )
  await tx.execute(sql`DELETE FROM music_artist WHERE music_id = ${dup}`)
  // UNIQUE (music_id, media_type, src) y (music_id, provider): se mueve solo
  // lo que el sobreviviente no tiene; lo repetido muere con el duplicado.
  const music_media = count(
    await tx.execute(sql`
      UPDATE music_media m SET music_id = ${keep}
      WHERE m.music_id = ${dup} AND NOT EXISTS (
        SELECT 1 FROM music_media k WHERE k.music_id = ${keep}
          AND k.media_type = m.media_type AND k.src = m.src)`)
  )
  await keepBestStreams(tx, keep, dup)
  const music_stream = count(
    await tx.execute(sql`
      UPDATE music_stream m SET music_id = ${keep}
      WHERE m.music_id = ${dup} AND NOT EXISTS (
        SELECT 1 FROM music_stream k
        WHERE k.music_id = ${keep} AND k.provider = m.provider)`)
  )
  // `version_id` es único global: no hay conflicto posible.
  const music_version = count(
    await tx.execute(
      sql`UPDATE music_version SET music_id = ${keep} WHERE music_id = ${dup}`
    )
  )
  return { anime_music, music_artist, music_media, music_stream, music_version }
}

const fillNulls = (tx: Executor, keep: number, dup: number) =>
  tx.execute(sql`
    UPDATE music s SET
      title = COALESCE(s.title, d.title),
      album = COALESCE(s.album, d.album),
      duration = COALESCE(s.duration, d.duration),
      lyrics = COALESCE(s.lyrics, d.lyrics),
      release_date = COALESCE(s.release_date, d.release_date),
      source = COALESCE(s.source, d.source)
    FROM music d WHERE s.id = ${keep} AND d.id = ${dup}`)

/** Fusiona un grupo dentro de la transacción `tx` (la abre el llamador). */
export const mergeGroup = async (
  tx: Executor,
  group: MergeGroup
): Promise<MergeCounts> => {
  const ids = group.tracks.map((t) => t.id)
  const locked = await tx.execute(
    sql`SELECT id FROM music WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::int) ORDER BY id FOR UPDATE`
  )
  const present = new Set((locked.rows as { id: number }[]).map((r) => r.id))
  const totals: MergeCounts = {
    anime_music: 0,
    music_artist: 0,
    music_media: 0,
    music_stream: 0,
    music_version: 0,
    deleted: 0,
  }
  if (!present.has(group.survivor)) return totals
  for (const dup of ids) {
    if (dup === group.survivor || !present.has(dup)) continue
    const moved = await moveChildren(tx, group.survivor, dup)
    for (const key of Object.keys(moved) as (keyof typeof moved)[]) {
      totals[key] += moved[key]
    }
    await fillNulls(tx, group.survivor, dup)
    await tx.execute(sql`DELETE FROM music WHERE id = ${dup}`)
    totals.deleted += 1
  }
  return totals
}
