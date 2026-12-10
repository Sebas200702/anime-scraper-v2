import { MAL_MUSIC_ID_BASE, normalizeSongTitle } from './malMusicIds.js'

/**
 * Gemelos sintéticos de música (S6): una canción con id real (AnimeThemes) y
 * otra con id reservado (`>= 1e9`, de MAL/ANN) para el mismo anime, tipo y
 * título normalizado. Pura: solo decide qué fila sintética se funde en cuál.
 */
export interface MusicRef {
  animeId: number
  id: number
  type: string
  title: string | null
}

export interface MusicTwinPair {
  animeId: number
  twinId: number
  realId: number
}

const keyOf = (m: Pick<MusicRef, 'animeId' | 'type' | 'title'>): string =>
  `${m.animeId}|${m.type}|${normalizeSongTitle(m.title)}`

/**
 * Empareja cada canción real entrante con la sintética que el anime ya tenía.
 * Sin título normalizado no se empareja (evita fundir canciones distintas).
 */
export const planMusicTwins = (
  incoming: readonly MusicRef[],
  existing: readonly MusicRef[]
): MusicTwinPair[] => {
  const twins = new Map<string, number>()
  for (const row of existing) {
    if (row.id < MAL_MUSIC_ID_BASE || !normalizeSongTitle(row.title)) continue
    const key = keyOf(row)
    const current = twins.get(key)
    if (current === undefined || row.id < current) twins.set(key, row.id)
  }

  const pairs = new Map<string, MusicTwinPair>()
  for (const row of incoming) {
    if (row.id >= MAL_MUSIC_ID_BASE) continue
    const twinId = twins.get(keyOf(row))
    if (twinId === undefined) continue
    pairs.set(`${row.animeId}:${twinId}`, {
      animeId: row.animeId,
      twinId,
      realId: row.id,
    })
  }
  return [...pairs.values()]
}
