import {
  DEFAULT_RELATION_TYPE,
  RELATION_ALIASES,
  type RelationType,
} from './constants.js'

const lookup = (type: string | null | undefined): RelationType | null => {
  const key = (type ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, ' ')
  return (
    RELATION_ALIASES[key] ?? RELATION_ALIASES[key.replace(/-/g, ' ')] ?? null
  )
}

/**
 * Tipo de relación en el estilo de título de MAL (`Side Story`,
 * `Alternative Setting`…) para anime y manga por igual. Acepta `SIDE_STORY`,
 * `side story`, `Side story`, enums de AniList y valores de la API de MAL;
 * lo desconocido es `Other`.
 */
export const normalizeRelationType = (
  type: string | null | undefined
): RelationType => lookup(type) ?? DEFAULT_RELATION_TYPE

/** Como `normalizeRelationType`, pero null si el valor no es reconocido. */
export const parseRelationType = lookup

/** Una relación nunca apunta al propio medio. */
export const isSelfRelation = (id: number, relatedId: number): boolean =>
  id === relatedId
