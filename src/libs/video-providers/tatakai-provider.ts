/**
 * Tatakai video provider backed by the self-hosted Toko sidecar API
 * (Snozxyx/Toko, the official Tatakai extension).
 *
 * @remarks
 * Verified against the primary source (`Snozxyx/Toko`, `api/src/server.js` +
 * bundled SDK):
 * - `GET {origin}/api/v3/toko/sources?anilistId={id}&episode={n}&stream=0`
 *   returns, with `stream=0`, a JSON envelope
 *   `{ sources, byLanguage, byType, providerStatus, count, cached, fetchedAt }`
 *   (NOT a bare array); SSE is the default, JSON only with `stream=0`.
 * - Each row is a normalized SourceResult carrying `url`, `source`/`server`,
 *   `sourceType` plus a computed `type` ('hls' | 'mp4' | 'torrent' | 'embed'),
 *   `quality` ('unknown' placeholder possible), `headers`, `audioLanguage`
 *   (inferLanguage defaults to 'ja'), `subtitles` ({url, label?, language,
 *   default?}), `refererCandidates` and `providerPriority` (ASC ranking,
 *   unranked = 1000+).
 *
 * Toko keys by AniList id, so a lookup without one is an immediate empty
 * result; the ProviderRegistry resolves the id from the mirrored DB. This
 * provider NEVER throws: any failure degrades to `EMPTY_RESULT`.
 *
 * Latency: a cold `sources` request fans out to ~80 upstream sites and can
 * take well over 2 minutes (measured ~142 s); cached responses answer in
 * milliseconds. The default timeout is therefore 3 minutes and configurable
 * via `TOKO_TIMEOUT_MS`.
 *
 * @see src/libs/video-providers/types.ts
 */
import { canonicalizeLanguage } from '../languages/canonical.js'
import { createProviderFetch } from './provider-proxy.js'
import type {
  NormalizedSubtitleTrack,
  NormalizedVideoSource,
  VideoAudioTrack,
  VideoProviderLookup,
  VideoProviderResult,
  VideoSourceProvider,
  VideoStreamFormat,
} from './types.js'

const DEFAULT_TOKO_ORIGIN = 'http://127.0.0.1:8099'

/**
 * Cold fan-out across Toko's upstream providers can exceed 2 minutes
 * (~142 s observed against the live sidecar); 3 minutes tolerates it while
 * keeping a hard ceiling. See {@link TatakaiProviderOptions.timeoutMs}.
 */
export const DEFAULT_TOKO_TIMEOUT_MS = 180_000
/**
 * Sorts after Miruro (sun 10 / hop 40 / bee 50), jkanime (30) and the Spanish
 * direct sources (20-29): measured playback audit shows Toko rows are the
 * least reliable, so they are a fallback, not the first choice. Knob (200)
 * still sorts after it.
 */
export const TATAKAI_PRIORITY = 70

/**
 * Toko upstreams whose mp4 links never play; rows from them are discarded.
 * Matched as a slug prefix on a `-` boundary because Toko appends the audio
 * track (`nebula-animegg-sub`, `nebula-animegg-dub`).
 */
const BROKEN_TOKO_SOURCES: ReadonlySet<string> = new Set(['nebula-animegg'])

/** Headers forwarded to the player; everything else (Cookie, auth, …) is dropped. */
const CANONICAL_HEADERS: Readonly<
  Record<string, 'Referer' | 'Origin' | 'User-Agent'>
> = {
  referer: 'Referer',
  origin: 'Origin',
  'user-agent': 'User-Agent',
}

const EMPTY_RESULT: VideoProviderResult = { sources: [], subtitles: [] }

export interface TatakaiProviderOptions {
  readonly origin?: string
  readonly fetchImpl?: typeof fetch
  readonly timeoutMs?: number
}

type TokoRow = Record<string, unknown>

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

const isHttpUrl = (value: string): boolean => {
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

const asRecord = (value: unknown): TokoRow | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as TokoRow)
    : null

/** Toko `type`/`sourceType` reduced to the formats we promote. */
const playableFormat = (row: TokoRow): VideoStreamFormat | null => {
  const raw = row.type ?? row.sourceType
  return raw === 'hls' || raw === 'mp4' ? raw : null
}

const audioForLanguage = (audioLanguage: string): VideoAudioTrack =>
  audioLanguage === 'ja' ? 'sub' : 'dub'

const languageRank = (audioLanguage: string): number =>
  audioLanguage === 'es' ? 0 : audioLanguage === 'en' ? 1 : 2

const providerPriorityOf = (row: TokoRow): number => {
  const value = row.providerPriority
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : Number.POSITIVE_INFINITY
}

/** Numeric resolution rank ('1080p' → 1080); unknown quality ranks lowest. */
const qualityRank = (quality: string | null): number => {
  const match = quality?.match(/^(\d+)/)
  return match ? Number.parseInt(match[1] ?? '0', 10) : 0
}

/**
 * Deterministic selection inside one audio group: language preference
 * (es > en > others) first, then `providerPriority` ASC (lower wins), then
 * numeric quality descending, then server name and src ASC as final ties.
 */
const compareRows = (a: TokoRow, b: TokoRow): number => {
  const langA = asString(a.audioLanguage) ?? 'und'
  const langB = asString(b.audioLanguage) ?? 'und'
  if (langA !== langB) return languageRank(langA) - languageRank(langB)

  const priorityA = providerPriorityOf(a)
  const priorityB = providerPriorityOf(b)
  if (priorityA !== priorityB) return priorityA - priorityB

  const qualityA = asString(a.quality)
  const qualityB = asString(b.quality)
  const qualityDelta = qualityRank(qualityB) - qualityRank(qualityA)
  if (qualityDelta !== 0) return qualityDelta

  const nameA = asString(a.server) ?? asString(a.source) ?? ''
  const nameB = asString(b.server) ?? asString(b.source) ?? ''
  if (nameA !== nameB) return nameA.localeCompare(nameB)

  return (asString(a.url) ?? '').localeCompare(asString(b.url) ?? '')
}

const whitelistHeaders = (row: TokoRow): Record<string, string> | null => {
  const raw = asRecord(row.headers)
  if (raw === null) return null
  const filtered: Record<string, string> = {}
  for (const [name, value] of Object.entries(raw)) {
    const canonical = CANONICAL_HEADERS[name.toLowerCase()]
    if (canonical === undefined || typeof value !== 'string') continue
    if (/[\r\n\0]/.test(value)) continue
    const trimmed = value.trim()
    if (trimmed.length === 0) continue
    filtered[canonical] = trimmed
  }
  return Object.keys(filtered).length > 0 ? filtered : null
}

/** Toko marks unknown quality with the literal 'unknown'; the contract wants null. */
const normalizeQuality = (quality: string | null): string | null =>
  quality === null || quality.toLowerCase() === 'unknown' ? null : quality

/** Contract-sanitized referer candidates: only non-empty string arrays pass. */
const refererCandidatesOf = (row: TokoRow): readonly string[] | undefined => {
  const raw = row.refererCandidates
  if (!Array.isArray(raw)) return undefined
  const candidates = raw.filter(
    (value): value is string => typeof value === 'string' && value.length > 0
  )
  return candidates.length > 0 ? candidates : undefined
}

const slugOf = (value: string | null): string =>
  (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-')

const isBrokenSlug = (slug: string): boolean => {
  for (const broken of BROKEN_TOKO_SOURCES) {
    if (slug === broken || slug.startsWith(`${broken}-`)) return true
  }
  return false
}

const isBrokenSource = (row: TokoRow): boolean =>
  [row.source, row.providerKey, row.providerName, row.server].some((value) =>
    isBrokenSlug(slugOf(asString(value)))
  )

const subtitleTracksOf = (row: TokoRow): NormalizedSubtitleTrack[] => {
  const raw = row.subtitles
  if (!Array.isArray(raw)) return []
  const tracks: NormalizedSubtitleTrack[] = []
  for (const entry of raw) {
    const record = asRecord(entry)
    if (record === null) continue
    const src = asString(record.url) ?? asString(record.src)
    const language = asString(record.language) ?? asString(record.label)
    if (src === null || !isHttpUrl(src) || language === null) continue
    const label = asString(record.label)
    tracks.push({
      provider: 'tatakai',
      language,
      ...(label !== null ? { label } : {}),
      src,
    })
  }
  return tracks
}

export class TatakaiProvider implements VideoSourceProvider {
  readonly id = 'tatakai' as const

  private readonly origin: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: TatakaiProviderOptions = {}) {
    this.origin = (options.origin ?? DEFAULT_TOKO_ORIGIN).replace(/\/+$/, '')
    this.fetchImpl = options.fetchImpl ?? createProviderFetch()
    this.timeoutMs =
      typeof options.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_TOKO_TIMEOUT_MS
  }

  async resolveEpisode(
    lookup: VideoProviderLookup
  ): Promise<VideoProviderResult> {
    try {
      const anilistId = lookup.anilistId
      if (
        anilistId === undefined ||
        anilistId === null ||
        !Number.isInteger(anilistId) ||
        anilistId <= 0 ||
        !Number.isInteger(lookup.episodeNumber) ||
        lookup.episodeNumber <= 0
      ) {
        return EMPTY_RESULT
      }

      const url = `${this.origin}/api/v3/toko/sources?anilistId=${anilistId}&episode=${lookup.episodeNumber}&stream=0`
      const response = await this.fetchImpl(url, {
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!response.ok) return EMPTY_RESULT

      const body: unknown = await response.json()
      const rows = Array.isArray(body)
        ? body
        : (asRecord(body)?.sources as unknown)
      if (!Array.isArray(rows)) return EMPTY_RESULT

      const playable = (rows as unknown[])
        .map((row) => asRecord(row))
        .filter((row): row is TokoRow => {
          if (row === null || playableFormat(row) === null) return false
          if (isBrokenSource(row)) return false
          const rowUrl = asString(row.url)
          return rowUrl !== null && isHttpUrl(rowUrl)
        })

      const bestPerAudio = new Map<VideoAudioTrack, TokoRow>()
      for (const row of playable) {
        const audio = audioForLanguage(asString(row.audioLanguage) ?? 'und')
        const current = bestPerAudio.get(audio)
        if (current === undefined || compareRows(row, current) < 0) {
          bestPerAudio.set(audio, row)
        }
      }

      const sources: NormalizedVideoSource[] = []
      const subtitles: NormalizedSubtitleTrack[] = []
      const seenSubtitles = new Set<string>()
      for (const audio of ['sub', 'dub'] as const) {
        const row = bestPerAudio.get(audio)
        if (row === undefined) continue
        const src = asString(row.url)
        const format = playableFormat(row)
        if (src === null || !isHttpUrl(src) || format === null) continue

        const serverLabel =
          asString(row.server) ??
          asString(row.source) ??
          asString(row.providerName) ??
          'Unknown'
        const languageTag = (asString(row.audioLanguage) ?? 'und').toUpperCase()

        sources.push({
          provider: 'tatakai',
          serverName: `${serverLabel} (${languageTag})`,
          audio,
          format,
          quality: normalizeQuality(asString(row.quality)),
          src,
          headers: whitelistHeaders(row),
          refererCandidates: refererCandidatesOf(row),
          priority: TATAKAI_PRIORITY,
          audioLanguage:
            canonicalizeLanguage(asString(row.audioLanguage) ?? '')?.code ??
            null,
          hardsubLanguage: null,
        })

        for (const track of subtitleTracksOf(row)) {
          const key = `${track.language}\0${track.src}`
          if (!seenSubtitles.has(key)) {
            seenSubtitles.add(key)
            subtitles.push(track)
          }
        }
      }

      return { sources, subtitles }
    } catch {
      return EMPTY_RESULT
    }
  }
}
