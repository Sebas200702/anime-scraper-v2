import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import { MAL_MUSIC_ID_BASE } from '../shared/malMusicIds.js'
import {
  type MusicRef,
  type MusicTwinPair,
  planMusicTwins,
} from '../shared/musicTwins.js'
import { chunk } from '../utils/chunk.js'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * Filas sintéticas (`>= 1e9`) que estos anime ya tienen enlazadas, con su
 * tipo y título, para cruzarlas con las canciones reales entrantes.
 */
const loadSyntheticMusic = async (
  tx: Tx,
  animeIds: number[]
): Promise<MusicRef[]> => {
  const found: MusicRef[] = []
  for (const batch of chunk([...new Set(animeIds)], 500)) {
    const rows = (
      await tx.execute(sql`
        SELECT am.anime_id, m.id, m.type, m.title
        FROM anime_music am
        JOIN music m ON m.id = am.music_id
        WHERE m.id >= ${MAL_MUSIC_ID_BASE}::int
          AND am.anime_id IN (${sql.join(
            batch.map((id) => sql`${id}::int`),
            sql`, `
          )})
      `)
    ).rows as unknown as {
      anime_id: number
      id: number
      type: string
      title: string | null
    }[]
    for (const row of rows) {
      found.push({
        animeId: Number(row.anime_id),
        id: Number(row.id),
        type: row.type,
        title: row.title,
      })
    }
  }
  return found
}

/**
 * Enlaza la canción real con su gemela sintética en vez de dejar dos filas:
 * el vínculo del anime pasa a la real (conserva nº de tema y episodios si la
 * real no los tenía), y artistas, streams y media de la gemela se copian sin
 * pisar. La gemela se borra solo si ningún otro anime la sigue usando.
 */
const linkTwins = async (tx: Tx, pairs: MusicTwinPair[]): Promise<void> => {
  for (const batch of chunk(pairs, 200)) {
    const values = sql.join(
      batch.map(
        (p) => sql`(${p.animeId}::int, ${p.twinId}::int, ${p.realId}::int)`
      ),
      sql`, `
    )
    const pairsCte = sql`(VALUES ${values}) AS p(anime_id, twin_id, real_id)`
    await tx.execute(sql`
      UPDATE anime_music r SET
        sequence = COALESCE(r.sequence, t.sequence),
        episodes = COALESCE(r.episodes, t.episodes)
      FROM ${pairsCte}
      JOIN anime_music t ON t.anime_id = p.anime_id AND t.music_id = p.twin_id
      WHERE r.anime_id = p.anime_id AND r.music_id = p.real_id
    `)
    await tx.execute(sql`
      DELETE FROM anime_music am USING ${pairsCte}
      WHERE am.anime_id = p.anime_id AND am.music_id = p.twin_id
        AND EXISTS (
          SELECT 1 FROM anime_music r
          WHERE r.anime_id = p.anime_id AND r.music_id = p.real_id
        )
    `)
    await tx.execute(sql`
      INSERT INTO music_artist (music_id, artist_id)
      SELECT DISTINCT p.real_id, ma.artist_id
      FROM ${pairsCte} JOIN music_artist ma ON ma.music_id = p.twin_id
      ON CONFLICT DO NOTHING
    `)
    await tx.execute(sql`
      INSERT INTO music_stream (music_id, provider, url, external_id, country)
      SELECT DISTINCT ON (p.real_id, s.provider)
             p.real_id, s.provider, s.url, s.external_id, s.country
      FROM ${pairsCte} JOIN music_stream s ON s.music_id = p.twin_id
      ON CONFLICT (music_id, provider) DO NOTHING
    `)
    await tx.execute(sql`
      INSERT INTO music_media (music_id, media_type, src, size, source, priority)
      SELECT DISTINCT ON (p.real_id, mm.media_type, mm.src)
             p.real_id, mm.media_type, mm.src, mm.size, mm.source, mm.priority
      FROM ${pairsCte} JOIN music_media mm ON mm.music_id = p.twin_id
      ON CONFLICT (music_id, media_type, src) DO NOTHING
    `)
    await tx.execute(sql`
      DELETE FROM music m
      WHERE m.id IN (${sql.join(
        batch.map((p) => sql`${p.twinId}::int`),
        sql`, `
      )})
        AND NOT EXISTS (SELECT 1 FROM anime_music am WHERE am.music_id = m.id)
    `)
  }
}

/**
 * Reconciliación antes de insertar (S6): tras escribir las canciones reales de
 * AnimeThemes, funde las gemelas sintéticas del mismo anime/tipo/título.
 * Devuelve cuántos pares se enlazaron.
 */
export const reconcileMusicTwins = async (
  tx: Tx,
  incoming: MusicRef[]
): Promise<number> => {
  if (incoming.length === 0) return 0
  const existing = await loadSyntheticMusic(
    tx,
    incoming.map((m) => m.animeId)
  )
  const pairs = planMusicTwins(incoming, existing)
  if (pairs.length > 0) await linkTwins(tx, pairs)
  return pairs.length
}
