import type { miruroTitle } from '../../schemas/miruro.js'

/** Forma de inserción de `miruro_title` (schema staging de la fuente). */
export type MiruroTitleInsert = typeof miruroTitle.$inferInsert

/** Row of `miruro_title` as stored (staging source shape). */
export type MiruroTitleRow = typeof miruroTitle.$inferSelect

/**
 * One video stream of a `/watch` page, as built in memory (nothing is stored:
 * sources are resolved on demand). Optional fields default when collapsed
 * into a {@link MiruroEpisodeRow}.
 */
export interface MiruroEpisodeInsert {
  readonly token: string
  readonly episodeNumber: number
  readonly audio: string
  readonly provider: string
  readonly serverName?: string | null
  readonly format: string
  readonly quality?: string | null
  readonly headers?: Record<string, string> | null
  readonly sealedSrc: string
  /** Provider storyboard (WebVTT + sprite), absent when the provider has none. */
  readonly thumbnails?: MiruroThumbnails
  readonly priority?: number
  readonly fetchedAt?: Date
}

/** Storyboard reference: absolute VTT url plus the headers its fetch needs. */
export interface MiruroThumbnails {
  readonly url: string
  readonly headers?: Record<string, string>
}

/** A {@link MiruroEpisodeInsert} with every default applied and a synthetic
 * `id` for deterministic tie-breaking. Named `Row` because the existing
 * `MiruroEpisode` type is the `/info` episode shape (T8 parser). */
export interface MiruroEpisodeRow {
  readonly id: number
  readonly token: string
  readonly episodeNumber: number
  readonly audio: string
  readonly provider: string
  readonly serverName: string | null
  readonly format: string
  readonly quality: string | null
  readonly headers: Record<string, string> | null
  readonly sealedSrc: string
  readonly thumbnails?: MiruroThumbnails
  readonly priority: number
  readonly fetchedAt: Date
}

/** One subtitle track of a `/watch` page, built in memory. */
export interface MiruroEpisodeSubtitleInsert {
  readonly token: string
  readonly episodeNumber: number
  readonly provider: string
  readonly language: string
  readonly src: string
  readonly fetchedAt?: Date
}

/**
 * Staging subtitle row plus the upstream label. The label has no staging
 * column: it only travels in memory so `canonicalizeLanguage` can tell
 * `po` + `POL` (Polish) from `po` + `POR` (Brazilian Portuguese).
 */
export type MiruroEpisodeSubtitleBuilt = MiruroEpisodeSubtitleInsert & {
  readonly label: string | null
}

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
  /** https VTT url of the provider storyboard, null when absent or invalid. */
  readonly thumbnailsUrl: string | null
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
