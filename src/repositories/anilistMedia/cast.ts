import type { AniListMediaProcessorResult } from '../../processors/anilistMedia.js'
import { animeCharacter } from '../../schemas/animeRelations.js'
import { characterVoiceActor } from '../../schemas/characterRelations.js'
import { mangaCharacter } from '../../schemas/mangaRelations.js'
import { batchUpsert } from '../../shared/batchUpsert.js'
import {
  matchCastCharacters,
  planCharacterExternal,
  reconcileAnilistCharacter,
} from '../../utils/anilistCast.js'
import { unique } from '../../utils/deduplicate.js'
import {
  findCharactersByAnilistId,
  insertCharacterPosters,
  loadCasts,
  upsertCharacterExternal,
} from './castSql.js'
import {
  type CharacterAttributes,
  fillCharacterAttributes,
  insertAnilistOnlyCharacters,
} from './characters.js'
import { findStaffId } from './staffIndex.js'

type Result = AniListMediaProcessorResult & { mediaId: number }

/**
 * Reparto de AniList de un tipo de medio. Cada personaje se empareja solo con
 * el reparto ya guardado de **ese** medio (nunca una búsqueda global); sin
 * pareja única queda como personaje solo-AniList (1e9 + id de AniList).
 */
export const saveCast = async (
  mediaType: 'ANIME' | 'MANGA',
  results: Result[],
  staffIndex: Map<string, number>
): Promise<void> => {
  if (results.length === 0) return
  const casts = await loadCasts(
    mediaType,
    results.map((r) => r.mediaId)
  )

  const links: { mediaId: number; characterId: number; role: string }[] = []
  const matched: CharacterAttributes[] = []
  const anilistOnly: CharacterAttributes[] = []
  const external: { characterId: number; anilistId: number }[] = []
  const posters: { characterId: number; src: string }[] = []
  const voices: { characterId: number; staffId: number; language: string }[] =
    []

  const castMatches = results.map((r) =>
    matchCastCharacters(r.characters, casts.get(r.mediaId) ?? [])
  )
  // Sin pareja en el reparto del medio: se busca por id externo en todo el
  // catálogo antes de acuñar un id sintético (S6, gemelos AniList ↔ MAL).
  const unmatchedIds = results.flatMap((r, i) =>
    r.characters
      .filter((c) => (castMatches[i]?.get(c.anilistId) ?? null) === null)
      .map((c) => c.anilistId)
  )
  const existing = await findCharactersByAnilistId(unmatchedIds)

  for (const [i, r] of results.entries()) {
    // Uno a uno dentro del reparto (S1): un existente que dos personajes de
    // AniList toman por nombre no lo toma ninguno.
    const matches = castMatches[i] as Map<number, number | null>
    for (const c of r.characters) {
      const hit = matches.get(c.anilistId) ?? null
      const reconciled =
        hit === null ? reconcileAnilistCharacter(c.anilistId, existing) : null
      const characterId =
        hit ?? (reconciled as { characterId: number }).characterId
      const attrs = { ...c, characterId }
      if (reconciled?.synthetic) anilistOnly.push(attrs)
      else matched.push(attrs)
      external.push({ characterId, anilistId: c.anilistId })
      if (c.image) posters.push({ characterId, src: c.image })
      links.push({ mediaId: r.mediaId, characterId, role: c.role })
      for (const va of c.voiceActors) {
        // Voces: cruce global por nombre de staff (sin cambios, fuera de S1).
        const staffId = findStaffId(staffIndex, va.name)
        if (staffId) voices.push({ characterId, staffId, language: 'Japanese' })
      }
    }
  }

  await insertAnilistOnlyCharacters(anilistOnly)
  await fillCharacterAttributes([...matched, ...anilistOnly])
  await upsertCharacterExternal(planCharacterExternal(external))
  await insertCharacterPosters(unique(posters, (p) => `${p.characterId}`))

  const key = (l: (typeof links)[number]) =>
    `${l.mediaId}:${l.characterId}:${l.role}`
  if (mediaType === 'ANIME') {
    await batchUpsert(
      animeCharacter,
      unique(links, key).map((l) => ({
        animeId: l.mediaId,
        characterId: l.characterId,
        role: l.role,
      })),
      3,
      'anime-character'
    )
  } else {
    await batchUpsert(
      mangaCharacter,
      unique(links, key).map((l) => ({
        mangaId: l.mediaId,
        characterId: l.characterId,
        role: l.role,
      })),
      3,
      'manga-character'
    )
  }

  await batchUpsert(
    characterVoiceActor,
    unique(voices, (v) => `${v.characterId}:${v.staffId}:${v.language}`),
    3,
    'character-voice-actor'
  )
}
