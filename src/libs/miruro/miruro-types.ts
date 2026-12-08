import type { miruroTitle } from '../../schemas/miruro.js'

/** Forma de inserción de `miruro_title` (schema staging de la fuente). */
export type MiruroTitleInsert = typeof miruroTitle.$inferInsert

/** `external_ids` del SSR: cada fuente es un array de ids como strings. */
export interface MiruroExternalIds {
  readonly [source: string]: readonly string[]
}

/** Conteos de disponibilidad del SSR; null = sin pista de ese audio. */
export interface MiruroEpisodeCounts {
  readonly raw: number | null
  readonly sub: number | null
  readonly dub: number | null
}

/**
 * Identidad de un título leída del SSR de `/info/<token>/<slug>` (S2). El
 * token es el alias de ruteo opaco que se guarda tal cual (nunca se invierte
 * ni sintetiza); el slug sale de `animeschedule`/`anime_planet` (regla
 * verificada en las fixtures grabadas) y permite mintear
 * `/watch/{token}/{slug}?ep={n}&audio={sub|dub}` (S3).
 */
export interface MiruroTitleInfo {
  readonly token: string
  readonly slug: string
  readonly externalIds: MiruroExternalIds
  readonly titleRomaji: string | null
  readonly titleEnglish: string | null
  readonly titleNative: string | null
  readonly format: string | null
  readonly status: string | null
  readonly episodeCounts: MiruroEpisodeCounts
  readonly description: string | null
}

/** Ventana de skip (OP/ED/recap) tal como viene del SSR. */
export interface MiruroSkipTime {
  readonly kind: string | null
  readonly startSeconds: number | null
  readonly endSeconds: number | null
}

/**
 * Episodio del SSR de `/info` (S3/S4): `episode_number` es la numeración
 * absoluta AniList (`ep` de la URL minteable) y el resto de campos alimenta
 * el cross-check contra fuentes oficiales. `skip_times` null del payload se
 * mapea a []; los campos ausentes o no escalar, a null.
 */
export interface MiruroEpisode {
  readonly episodeNumber: number
  readonly absoluteNumber: number | null
  readonly airedSeasonNumber: number | null
  readonly kind: string | null
  readonly canonType: string | null
  readonly title: string | null
  readonly synopsis: string | null
  readonly thumbnailUrl: string | null
  readonly airedOn: string | null
  readonly durationSeconds: number | null
  readonly finaleType: string | null
  readonly skipTimes: readonly MiruroSkipTime[]
}
