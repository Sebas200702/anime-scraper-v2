/**
 * Vocabularios canónicos del catálogo (S5 de data-reconciliation). anidev-v2 es
 * el dueño del esquema; el scraper escribe siempre estos valores, sin importar
 * si el dato viene de MAL, Jikan, AniList o AnimeThemes.
 */

/** `anime_character.role` / `manga_character.role`. */
export const CAST_ROLES = ['Main', 'Supporting', 'Background'] as const
export type CastRole = (typeof CAST_ROLES)[number]
export const DEFAULT_CAST_ROLE: CastRole = 'Supporting'

/** `anime_relation.relation_type` / `manga_relation.relation_type`. */
export const RELATION_TYPES = [
  'Sequel',
  'Prequel',
  'Side Story',
  'Alternative Setting',
  'Alternative Version',
  'Parent Story',
  'Full Story',
  'Spin-off',
  'Summary',
  'Character',
  'Adaptation',
  'Other',
] as const
export type RelationType = (typeof RELATION_TYPES)[number]
export const DEFAULT_RELATION_TYPE: RelationType = 'Other'

/** Alias (clave normalizada: minúsculas, sin `_`/`-`) → valor canónico. */
export const RELATION_ALIASES: Record<string, RelationType> = {
  sequel: 'Sequel',
  prequel: 'Prequel',
  'side story': 'Side Story',
  alternative: 'Alternative Setting',
  'alternative setting': 'Alternative Setting',
  'alternative version': 'Alternative Version',
  parent: 'Parent Story',
  'parent story': 'Parent Story',
  'full story': 'Full Story',
  'spin off': 'Spin-off',
  spinoff: 'Spin-off',
  summary: 'Summary',
  compilation: 'Summary',
  character: 'Character',
  adaptation: 'Adaptation',
  source: 'Other',
  contains: 'Other',
  other: 'Other',
}

/** `manga.status`: minúsculas con `_` (vocabulario de la API de MAL). */
export const MANGA_STATUSES = [
  'finished',
  'currently_publishing',
  'on_hiatus',
  'not_yet_published',
  'discontinued',
] as const
export type MangaStatus = (typeof MANGA_STATUSES)[number]

/** Alias (minúsculas, `_`) → valor canónico; incluye los enums de AniList. */
export const MANGA_STATUS_ALIASES: Record<string, MangaStatus> = {
  finished: 'finished',
  releasing: 'currently_publishing',
  publishing: 'currently_publishing',
  currently_publishing: 'currently_publishing',
  hiatus: 'on_hiatus',
  on_hiatus: 'on_hiatus',
  not_yet_released: 'not_yet_published',
  not_yet_published: 'not_yet_published',
  cancelled: 'discontinued',
  canceled: 'discontinued',
  discontinued: 'discontinued',
}

/** `music.type`. */
export const MUSIC_TYPES = ['OP', 'ED'] as const
export type MusicType = (typeof MUSIC_TYPES)[number]
