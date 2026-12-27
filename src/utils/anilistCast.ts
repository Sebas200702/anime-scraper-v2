import { REFUSED_LINKS } from '../libs/character-links/refused.js'
import { isRealImageUrl } from '../shared/imagePlaceholders.js'
import {
  normalizeCastRole,
  normalizeRelationType,
} from '../shared/vocabulary/index.js'
import { acceptsNameLink } from './anilistNameLink.js'
import { characterNameKeys, normalizeCharacterName } from './characterName.js'

/**
 * Decisiones puras del pase profundo de AniList (sin DB): emparejar un
 * personaje con el reparto **del mismo medio**, roles y relaciones en el
 * vocabulario MAL, filtro de retratos y guarda de idMal.
 */

/**
 * Rango reservado para personajes que solo existen en AniList: los ids de MAL
 * no pasan de ~306.000, así que 1e9 + id de AniList no colisiona.
 */
export const ANILIST_ONLY_ID_BASE = 1_000_000_000

/** Fila del reparto ya guardado de un medio (character + character_external). */
export interface CastMember {
  characterId: number
  name: string | null
  anilistId: number | null
  /** Nicknames of the row. */
  otherNames?: readonly (string | null)[]
  nativeName?: string | null
  /** As the biography states it. */
  gender?: string | null
  /** AniList ids Wikidata gives for the row. */
  knownAnilistIds?: readonly number[]
}

export interface CastCandidate {
  anilistId: number
  name: string | null
  alternativeNames?: readonly (string | null)[]
  nativeName?: string | null
  gender?: string | null
}

const single = (ids: number[]): number | null => {
  const distinct = [...new Set(ids)]
  return distinct.length === 1 ? (distinct[0] as number) : null
}

/**
 * Id interno del personaje del reparto que corresponde a `candidate`, o null.
 * Primero por `character_external.anilist_id`; después por nombre normalizado
 * (completo + alternativos). Exige exactamente un candidato.
 */
export function matchCastCharacter(
  candidate: CastCandidate,
  cast: readonly CastMember[]
): number | null {
  const byId = single(
    cast
      .filter((m) => m.anilistId === candidate.anilistId)
      .map((m) => m.characterId)
  )
  if (byId !== null) return byId

  const keys = new Set(
    characterNameKeys(candidate.name, candidate.alternativeNames ?? [])
  )
  if (keys.size === 0) return null
  return single(
    cast
      .filter((m) => m.anilistId === null)
      .filter((m) => {
        const key = normalizeCharacterName(m.name)
        return key !== null && keys.has(key)
      })
      .map((m) => m.characterId)
  )
}

/**
 * Emparejamiento uno a uno de todo el reparto de AniList de un medio:
 * `anilistId` → id interno o null. Un match por anilist_id siempre gana; un
 * personaje existente que dos personajes de AniList distintos toman por nombre
 * no lo toma ninguno (p. ej. dos "Guard"). No depende del orden de entrada.
 * Un enlace por nombre pasa además por `acceptsNameLink`.
 */
export function matchCastCharacters(
  candidates: readonly CastCandidate[],
  cast: readonly CastMember[],
  refused: ReadonlySet<string> = REFUSED_LINKS
): Map<number, number | null> {
  const byAnilistId = new Map<number, CastCandidate>()
  for (const c of candidates) {
    if (!byAnilistId.has(c.anilistId)) byAnilistId.set(c.anilistId, c)
  }

  const result = new Map<number, number | null>()
  const takenById = new Set<number>()
  for (const c of byAnilistId.values()) {
    const hit = single(
      cast.filter((m) => m.anilistId === c.anilistId).map((m) => m.characterId)
    )
    result.set(c.anilistId, hit)
    if (hit !== null) takenById.add(hit)
  }

  const free = cast.filter(
    (m) => m.anilistId === null && !takenById.has(m.characterId)
  )
  const byName = new Map<number, number>()
  const claims = new Map<number, number>()
  for (const c of byAnilistId.values()) {
    if (result.get(c.anilistId) !== null) continue
    const hit = matchCastCharacter(c, free)
    if (hit === null) continue
    byName.set(c.anilistId, hit)
    claims.set(hit, (claims.get(hit) ?? 0) + 1)
  }
  for (const [anilistId, hit] of byName) {
    if (claims.get(hit) !== 1 || refused.has(`${hit}:${anilistId}`)) continue
    const candidate = byAnilistId.get(anilistId)!
    const member = free.find((m) => m.characterId === hit)!
    if (acceptsNameLink(candidate, member, [...byAnilistId.values()], cast))
      result.set(anilistId, hit)
  }
  return result
}

/** Fila existente que lleva un id de AniList (character_external / character). */
export interface ExistingAnilistCharacter {
  anilistId: number
  characterId: number
}

/**
 * Reconciliación antes de insertar (S6): un personaje de AniList sin pareja en
 * el reparto del medio se busca por id externo en todo el catálogo. Gana la
 * fila real de MAL (id menor a 1e9) sobre una sintética; sin ninguna fila se
 * acuña el id sintético `1e9 + id de AniList`.
 */
export function reconcileAnilistCharacter(
  anilistId: number,
  existing: readonly ExistingAnilistCharacter[]
): { characterId: number; synthetic: boolean } {
  const real = existing
    .filter(
      (e) => e.anilistId === anilistId && e.characterId < ANILIST_ONLY_ID_BASE
    )
    .map((e) => e.characterId)
  if (real.length > 0) {
    return { characterId: Math.min(...real), synthetic: false }
  }
  return { characterId: ANILIST_ONLY_ID_BASE + anilistId, synthetic: true }
}

/**
 * Filas de `character_external` a escribir: una por personaje y cada
 * anilist_id una sola vez por lote (el índice parcial es único; un repetido va
 * con anilist_id null para no romper la sentencia).
 */
export function planCharacterExternal(
  rows: readonly { characterId: number; anilistId: number }[]
): { characterId: number; anilistId: number | null }[] {
  const seenCharacters = new Set<number>()
  const seenAnilist = new Set<number>()
  const out: { characterId: number; anilistId: number | null }[] = []
  for (const row of rows) {
    if (seenCharacters.has(row.characterId)) continue
    seenCharacters.add(row.characterId)
    const free = !seenAnilist.has(row.anilistId)
    seenAnilist.add(row.anilistId)
    out.push({
      characterId: row.characterId,
      anilistId: free ? row.anilistId : null,
    })
  }
  return out
}

/** Rol de AniList → vocabulario canónico (Main / Supporting / Background). */
export const mapCastRole = normalizeCastRole

/** Tipo de relación de AniList/MAL → vocabulario canónico (estilo MAL). */
export const mapRelationType = (type: string | null | undefined): string =>
  normalizeRelationType(type)

/** Retrato real (no el placeholder `/default.jpg|png` de AniList). */
export function isRealAnilistImage(
  src: string | null | undefined
): src is string {
  return isRealImageUrl(src)
}

/**
 * Medio al que se adjunta el pase: el de la tarea. Si AniList dice otro idMal,
 * se salta (mediaId null) para no colgar un reparto en el medio equivocado.
 */
export function resolveCastMediaId(
  taskMediaId: number | null | undefined,
  anilistIdMal: number | null | undefined
):
  | { mediaId: number | null }
  | { mediaId: null; mismatch: { taskMediaId: number; anilistIdMal: number } } {
  if (!taskMediaId) return { mediaId: anilistIdMal ?? null }
  if (anilistIdMal && anilistIdMal !== taskMediaId) {
    return { mediaId: null, mismatch: { taskMediaId, anilistIdMal } }
  }
  return { mediaId: taskMediaId }
}
