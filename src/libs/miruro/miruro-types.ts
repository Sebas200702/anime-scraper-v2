import type { episodeSource, episodeSubtitle } from '../../schemas/episode.js'
import type {
  miruroEpisode,
  miruroEpisodeSubtitle,
  miruroTitle,
} from '../../schemas/miruro.js'

/** Forma de inserción de `miruro_title` (schema staging de la fuente). */
export type MiruroTitleInsert = typeof miruroTitle.$inferInsert

/** Row of `miruro_title` as stored (staging source shape). */
export type MiruroTitleRow = typeof miruroTitle.$inferSelect

/** Forma de inserción de `miruro_episode` (staging de video por server). */
export type MiruroEpisodeInsert = typeof miruroEpisode.$inferInsert

/** Row of `miruro_episode` as stored. Named `Row` because the existing
 * `MiruroEpisode` type is the `/info` episode shape (T8 parser). */
export type MiruroEpisodeRow = typeof miruroEpisode.$inferSelect

/** Forma de inserción de `miruro_episode_subtitle` (staging de subtítulos). */
export type MiruroEpisodeSubtitleInsert =
  typeof miruroEpisodeSubtitle.$inferInsert

/**
 * Staging subtitle row plus the upstream label. The label has no staging
 * column: it only travels in memory so `canonicalizeLanguage` can tell
 * `po` + `POL` (Polish) from `po` + `POR` (Brazilian Portuguese).
 */
export type MiruroEpisodeSubtitleBuilt = MiruroEpisodeSubtitleInsert & {
  readonly label: string | null
}

/** Row of `miruro_episode_subtitle` as stored. */
export type MiruroEpisodeSubtitleRow = typeof miruroEpisodeSubtitle.$inferSelect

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

/** Watch SSR track variant: `ssub` (requested audio + soft subs),
 * `sub` (Japanese audio, hard-subbed) and `dub` (dubbed audio). */
export type MiruroWatchTrack = 'ssub' | 'sub' | 'dub'

/** Staging audio (anidev `episode_source.audio` shape): `sub` | `dub`. */
export type MiruroWatchAudio = 'sub' | 'dub'

/** Resolved stream of a watch SSR server: URL verbatim from the upstream. */
export interface MiruroWatchStream {
  readonly url: string
  readonly format: string
  readonly quality: string | null
}

/**
 * Server of a watch SSR provider: `headers` as a flat key→value map exactly
 * as carried (null when the provider declares none), resolved streams and
 * `embedUrl` for iframe-only providers (`player: "iframe"` in the config,
 * e.g. `bun`) which carry no streams — typed, never dropped silently.
 */
export interface MiruroWatchServer {
  readonly server: string
  readonly headers: Readonly<Record<string, string>> | null
  readonly streams: readonly MiruroWatchStream[]
  readonly embedUrl: string | null
}

/**
 * Provider inside a watch SSR track (S5). `track` is the raw SSR variant;
 * `audio` is the staging mapping: `ssub` follows the requested audio (soft
 * subs of the same audio), `sub`/`dub` are literal. `position` is the
 * provider order inside its track, as carried by the SSR.
 */
export interface MiruroWatchProvider {
  readonly provider: string
  readonly track: MiruroWatchTrack
  readonly audio: MiruroWatchAudio
  readonly position: number
  readonly servers: readonly MiruroWatchServer[]
  readonly subtitles: readonly MiruroWatchSubtitle[]
}

/** Subtitle track of a watch SSR provider (format `vtt`, upstream file
 * verbatim — WEBVTT disguised as `.jpeg`, `.vtt` or `.srt`). */
export interface MiruroWatchSubtitle {
  readonly language: string
  readonly label: string | null
  readonly url: string
  readonly format: string | null
  readonly isDefault: boolean
}

/**
 * Data of the watch SSR `/watch/{token}/{slug}?ep={n}&audio={sub|dub}`
 * (S3/S5). `episodeNumber` is the number the page itself declares in
 * `sourcesData` (absolute AniList numbering) — never invented or derived
 * from the URL. `episodeTitle` comes from the page's episodes payload (null
 * when the page does not carry it). `providerOrder` is the global order as
 * carried by the SSR; the `tracks` providers arrive in document order.
 */
export interface MiruroWatchInfo {
  readonly episodeNumber: number
  readonly episodeTitle: string | null
  readonly providers: readonly MiruroWatchProvider[]
  readonly providerOrder: readonly string[]
}

/** Insert shape for mirrored catalog `episode_source`. */
export type EpisodeSourceInsert = typeof episodeSource.$inferInsert

/** Insert shape for mirrored catalog `episode_subtitle`. */
export type EpisodeSubtitleInsert = typeof episodeSubtitle.$inferInsert

/** Options for promoting staged Miruro sources and subtitles into the catalog. */
export interface MiruroPromoteOptions {
  readonly dry?: boolean
  readonly limit?: number
  readonly token?: string
  readonly anilistId?: number
  readonly createMissingEpisodes?: boolean
}

/** A `miruro_title` row that could not be resolved to any catalog `anime`. */
export interface UnresolvedMiruroTitle {
  readonly token: string
  readonly slug: string
  readonly anilistId: number
  readonly malId: number | null
}

/** A staged episode number that has no matching `episode(anime_id, number)` row. */
export interface MissingMiruroEpisode {
  readonly token: string
  readonly slug: string
  readonly animeId: number
  readonly episodeNumber: number
}

/** Typed summary report of a Miruro-to-catalog promotion run. */
export interface MiruroPromoteReport {
  readonly dry: boolean
  readonly scannedTitles: number
  readonly matchedTitles: number
  readonly matchedByAnilistId: number
  readonly matchedByMalId: number
  readonly promotedSources: number
  readonly promotedSubtitles: number
  readonly collapsedDuplicateServers: number
  readonly createdEpisodes: number
  readonly missingAnime: readonly UnresolvedMiruroTitle[]
  readonly missingEpisodes: readonly MissingMiruroEpisode[]
}
