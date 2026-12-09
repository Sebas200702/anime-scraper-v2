import type { MusicType } from './constants.js'

/**
 * `music.type` canónico: `OP` | `ED`. Entiende `opening`, `ending`,
 * `Opening Theme`, `OP2`, `ED1`… Cualquier otro tipo (p. ej. insert songs)
 * devuelve null: el catálogo solo modela OP y ED.
 */
export const normalizeMusicType = (
  type: string | null | undefined
): MusicType | null => {
  const key = (type ?? '').trim().toLowerCase()
  if (/^(op|opening)(\b|\d|\s|_|-|$)/.test(key)) return 'OP'
  if (/^(ed|ending)(\b|\d|\s|_|-|$)/.test(key)) return 'ED'
  return null
}
