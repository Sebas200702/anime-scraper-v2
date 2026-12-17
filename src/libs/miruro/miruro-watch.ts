/**
 * Parser of the Miruro `/watch/{token}/{slug}?ep={n}&audio={sub|dub}` SSR
 * (T11, S3/S5) over the same SvelteKit hydration the other pages use
 * (`extractChunks` + `extractMiruroInlinePayloads`; strict literal and uneval
 * forms, NEVER eval).
 *
 * Measured contract (docs/miruro-scraping-methodology.md §T4/§T5, fixture
 * `tests/fixtures/miruro/watch-one-piece-ep1179-sub.html`):
 * - `sourcesData` is the payload shaped `{episodeNumber, tracks, config,
 *   providerOrder}`; `tracks` carries `[{track: 'ssub'|'sub'|'dub', providers}]`.
 *   Identification is by CONTENT (object shape), never by chunk id or
 *   document order (rule established in T8: the order varies per page).
 * - The stream URLs in the SSR arrive RESOLVED and their path tokens are NOT
 *   sealed with the static key (T5 correction, verified with an unseal test).
 *   The durable token anidev consumes (`episode_source.src`) is
 *   `seal(resolvedUrl)` with the static XOR key: anidev's proxy unseals it to
 *   recover the URL and re-seals it towards keeply (s1/s2). The scraper seals
 *   and stores it as-is; it never unseals for storage.
 * - `ssub` = requested audio with soft subtitles (files per provider);
 *   `sub` = Japanese audio without subs; `dub` = dubbed audio. A page can
 *   carry all three variants (e.g. `audio=dub` with dub available).
 * - Iframe providers (`config.<p>.player === 'iframe'`, e.g. `bun`) carry
 *   servers with `embed` and no streams: typed with `embedUrl`, never dropped
 *   silently, and they produce no staging rows (the anidev `format` enum is
 *   hls|mp4|webm).
 * - Subtitles live per provider and differ between providers (sun: WEBVTT
 *   disguised as `.jpeg`; bee/hop: `.vtt`; knob: `.srt`), so staging stacks
 *   them by (token, ep, provider, language, src).
 */
import { MiruroParseError } from './miruro-error.js'
import { extractChunks, extractMiruroInlinePayloads } from './miruro-extract.js'
import type {
  MiruroEpisodeInsert,
  MiruroEpisodeSubtitleBuilt,
  MiruroWatchAudio,
  MiruroWatchInfo,
  MiruroWatchProvider,
  MiruroWatchServer,
  MiruroWatchSubtitle,
  MiruroWatchTrack,
} from './miruro-types.js'

/**
 * `PUBLIC_PROXY_OBF_KEY` verbatim from the Miruro SSR bootstrap
 * (`__sveltekit_jjd15k.env`, 16 hex bytes). Static: sealing the same URL is
 * reproducible across sessions; the canary watches that the SSR keeps
 * serving it (if it rotates, old tokens stop unsealing in anidev).
 */
export const MIRURO_SEAL_KEY = 'a54d389c18527d9fd3e7f0643e27edbe'

const SEAL_KEY_BYTES = (() => {
  const bytes = new Uint8Array(MIRURO_SEAL_KEY.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(MIRURO_SEAL_KEY.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
})()

/**
 * Seals a URL with Miruro's bundle obfuscation layer (repeating-key XOR +
 * unpadded base64url; port of the bundle's `$n`/`Qn`/`Zn`, validated
 * byte-for-byte against the live proxy in T5:
 * `seal('https://strm.cx/') === 'zTlM7GtoUrCgk4IJEESVkQ'`).
 */
export const sealMiruroUrl = (url: string): string => {
  const bytes = new TextEncoder().encode(url)
  const keyLength = SEAL_KEY_BYTES.length
  for (let i = 0; i < bytes.length; i++) {
    const keyByte = SEAL_KEY_BYTES[i % keyLength] ?? 0
    bytes[i] = (bytes[i] ?? 0) ^ keyByte
  }
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const isKnownFormat = (format: string): boolean =>
  format === 'hls' || format === 'mp4' || format === 'webm'

const isKnownTrack = (track: string): track is MiruroWatchTrack =>
  track === 'ssub' || track === 'sub' || track === 'dub'

const mapTrackToAudio = (
  track: MiruroWatchTrack,
  requestedAudio: MiruroWatchAudio
): MiruroWatchAudio => {
  // `ssub` carries the soft subs OF THE REQUESTED AUDIO; `sub`/`dub` name the
  // literal audio (verified with the audio=sub and audio=dub pages).
  return track === 'ssub' ? requestedAudio : track
}

/** Result of scanning the hydration payloads for the shapes this parser needs. */
interface PayloadMatches {
  readonly sourcesData: Record<string, unknown> | null
  readonly sourcesDataCount: number
  readonly episodesData: Record<string, unknown> | null
  readonly episodesDataCount: number
}

/**
 * Finds `sourcesData`-shaped objects (`tracks` array + numeric
 * `episodeNumber`) and `episodesData`-shaped objects (`episodes` array whose
 * entries carry `number` and `title`) walking the `.resolve` chunks plus the
 * `kit.start` inline entries depth-first.
 */
const collectPayloadMatches = (
  payloads: readonly unknown[]
): PayloadMatches => {
  let sourcesData: Record<string, unknown> | null = null
  let sourcesDataCount = 0
  let episodesData: Record<string, unknown> | null = null
  let episodesDataCount = 0
  const stack: unknown[] = [...payloads]
  while (stack.length > 0) {
    const current = stack.pop()
    const record = asRecord(current)
    if (record === null) {
      if (Array.isArray(current)) stack.push(...current)
      continue
    }
    if (Array.isArray(record.tracks)) {
      sourcesDataCount += 1
      if (sourcesData === null) sourcesData = record
    }
    const episodes = record.episodes
    const first = Array.isArray(episodes) ? asRecord(episodes[0]) : null
    if (
      first !== null &&
      typeof first.number === 'number' &&
      typeof first.title === 'string'
    ) {
      episodesDataCount += 1
      if (episodesData === null) episodesData = record
    }
    for (const child of Object.values(record)) stack.push(child)
  }
  return { sourcesData, sourcesDataCount, episodesData, episodesDataCount }
}

const mapServer = (raw: unknown, provider: string): MiruroWatchServer => {
  const record = asRecord(raw)
  if (record === null) {
    throw new MiruroParseError(`the server of ${provider} is not an object`)
  }
  const name = record.server
  if (typeof name !== 'string' || name === '') {
    throw new MiruroParseError(
      `the server of ${provider} carries no name: without it there is no staging refresh key`
    )
  }
  const headersRaw = asRecord(record.headers)
  const headers: Record<string, string> | null =
    headersRaw === null
      ? null
      : Object.fromEntries(
          Object.entries(headersRaw).filter(
            (entry): entry is [string, string] =>
              typeof entry[0] === 'string' && typeof entry[1] === 'string'
          )
        )
  const streamsRaw = Array.isArray(record.streams) ? record.streams : []
  const streams = streamsRaw.map((streamRaw) => {
    const stream = asRecord(streamRaw)
    if (stream === null) {
      throw new MiruroParseError(
        `the stream of ${provider}/${name} is not an object`
      )
    }
    const url = stream.url
    if (typeof url !== 'string' || url === '') {
      throw new MiruroParseError(
        `the stream of ${provider}/${name} carries no url: a server without its sealed token is never silent (S7)`
      )
    }
    const format = stream.format
    if (typeof format !== 'string' || !isKnownFormat(format)) {
      throw new MiruroParseError(
        `the stream of ${provider}/${name} carries format "${String(format)}"; the anidev enum is hls|mp4|webm`
      )
    }
    return {
      url,
      format,
      quality: typeof stream.quality === 'string' ? stream.quality : null,
    }
  })
  const embedRaw = record.embed
  const embedUrl =
    typeof embedRaw === 'string' && embedRaw !== ''
      ? embedRaw
      : asRecord(embedRaw) !== null &&
          typeof (embedRaw as Record<string, unknown>).url === 'string'
        ? ((embedRaw as Record<string, unknown>).url as string)
        : null
  if (streams.length === 0 && embedUrl === null) {
    throw new MiruroParseError(
      `the server ${name} of ${provider} carries neither streams nor an embed: unknown SSR shape`
    )
  }
  return { server: name, headers, streams, embedUrl }
}

const mapSubtitle = (raw: unknown, provider: string): MiruroWatchSubtitle => {
  const record = asRecord(raw)
  if (record === null) {
    throw new MiruroParseError(`the subtitle of ${provider} is not an object`)
  }
  const language = record.language
  const file = record.file
  if (
    typeof language !== 'string' ||
    language === '' ||
    typeof file !== 'string' ||
    file === ''
  ) {
    throw new MiruroParseError(
      `a subtitle of ${provider} carries no language or file: never dropped silently (S7)`
    )
  }
  return {
    language,
    label: typeof record.label === 'string' ? record.label : null,
    url: file,
    format: typeof record.format === 'string' ? record.format : null,
    isDefault: record.default === true,
  }
}

/** Reads `thumbnails.vtt` (or a bare string); only absolute https urls pass. */
const mapThumbnailsUrl = (raw: unknown): string | null => {
  const record = asRecord(raw)
  const candidate = typeof raw === 'string' ? raw : record?.vtt
  if (typeof candidate !== 'string') return null
  try {
    return new URL(candidate).protocol === 'https:' ? candidate : null
  } catch {
    return null
  }
}

const mapProvider = (
  raw: unknown,
  track: MiruroWatchTrack,
  audio: MiruroWatchAudio,
  position: number
): MiruroWatchProvider => {
  const record = asRecord(raw)
  if (record === null) {
    throw new MiruroParseError('the provider of a track is not an object')
  }
  const name = record.provider
  if (typeof name !== 'string' || name === '') {
    throw new MiruroParseError('the provider of a track carries no name')
  }
  const serversRaw = Array.isArray(record.servers) ? record.servers : []
  const subtitlesRaw = Array.isArray(record.subtitles) ? record.subtitles : []
  return {
    provider: name,
    track,
    audio,
    position,
    servers: serversRaw.map((server) => mapServer(server, name)),
    subtitles: subtitlesRaw.map((subtitle) => mapSubtitle(subtitle, name)),
    thumbnailsUrl: mapThumbnailsUrl(record.thumbnails),
  }
}

/**
 * Parses the watch SSR into the typed pipe structure (S5).
 *
 * `requestedAudio` is the audio minted in the URL (`sub`|`dub`): the page
 * does not declare it in the payload, and the `ssub` track (soft subs)
 * follows THAT audio. `ep` is NOT passed: the episode number is the one the
 * page itself declares in `sourcesData` — never invented from the URL
 * (T11 rule).
 *
 * Fails with MiruroParseError when: there is no sourcesData payload, more
 * than one (ambiguity), 0 providers, 0 servers, a stream without url, a
 * server with neither streams nor embed, an unknown track or stream format,
 * a subtitle without language or file, or a missing `episodeNumber` — never
 * a silent empty result (S7).
 */
export const parseMiruroWatch = (
  html: string,
  requestedAudio: MiruroWatchAudio
): MiruroWatchInfo => {
  if (requestedAudio !== 'sub' && requestedAudio !== 'dub') {
    throw new MiruroParseError(
      `requested audio "${String(requestedAudio)}" is invalid: the watch URL mints sub|dub`
    )
  }
  const payloads: unknown[] = [...extractChunks(html).values()]
  payloads.push(...extractMiruroInlinePayloads(html))
  const { sourcesData, sourcesDataCount, episodesData, episodesDataCount } =
    collectPayloadMatches(payloads)
  if (sourcesData === null) {
    throw new MiruroParseError('the watch SSR carries no sourcesData payload')
  }
  if (sourcesDataCount > 1) {
    throw new MiruroParseError(
      `the watch SSR carries ${sourcesDataCount} sourcesData-shaped payloads; data is ambiguous`
    )
  }
  if (episodesDataCount > 1) {
    throw new MiruroParseError(
      `the watch SSR carries ${episodesDataCount} episodesData-shaped payloads; data is ambiguous`
    )
  }
  const episodeNumber = sourcesData.episodeNumber
  if (typeof episodeNumber !== 'number' || !Number.isFinite(episodeNumber)) {
    throw new MiruroParseError(
      'sourcesData carries no numeric episodeNumber: without it nothing is staged (the number is never invented)'
    )
  }

  const tracksRaw = sourcesData.tracks
  if (!Array.isArray(tracksRaw)) {
    throw new MiruroParseError('sourcesData carries no tracks array')
  }
  const providers: MiruroWatchProvider[] = []
  for (const trackRaw of tracksRaw) {
    const trackRecord = asRecord(trackRaw)
    if (trackRecord === null) {
      throw new MiruroParseError('the sourcesData track is not an object')
    }
    const trackName = trackRecord.track
    if (typeof trackName !== 'string' || !isKnownTrack(trackName)) {
      throw new MiruroParseError(
        `unknown watch track "${String(trackName)}": the SSR carried a variant outside the contract (ssub|sub|dub)`
      )
    }
    const audio = mapTrackToAudio(trackName, requestedAudio)
    const providersRaw = Array.isArray(trackRecord.providers)
      ? trackRecord.providers
      : []
    providers.push(
      ...providersRaw.map((provider, position) =>
        mapProvider(provider, trackName, audio, position)
      )
    )
  }
  const serverCount = providers.reduce((sum, p) => sum + p.servers.length, 0)
  if (providers.length === 0) {
    throw new MiruroParseError(
      'sourcesData carries 0 providers: a page with no variants is never silent (S7)'
    )
  }
  if (serverCount === 0) {
    throw new MiruroParseError(
      'sourcesData carries 0 servers across all providers: no video sources, never silent (S7)'
    )
  }

  // Episode title: the episodesData entry whose `number` matches the page's
  // episodeNumber (watch episodes carry absolute AniList numbering, verified
  // 1..1180 in the fixture). Missing → null.
  let episodeTitle: string | null = null
  if (episodesData !== null) {
    const episodes = Array.isArray(episodesData.episodes)
      ? episodesData.episodes
      : []
    const entry = episodes
      .map(asRecord)
      .find(
        (record) =>
          record !== null &&
          record.number === episodeNumber &&
          typeof record.title === 'string'
      )
    episodeTitle = typeof entry?.title === 'string' ? entry.title : null
  }

  const providerOrderRaw = sourcesData.providerOrder
  const providerOrder = Array.isArray(providerOrderRaw)
    ? providerOrderRaw.filter(
        (name): name is string => typeof name === 'string'
      )
    : []

  return { episodeNumber, episodeTitle, providers, providerOrder }
}

/**
 * Mapping result: episode rows, subtitle rows and the variants dropped by
 * staging-key collision (reported to the caller, never silent).
 */
export interface MiruroEpisodeRows {
  readonly rows: readonly MiruroEpisodeInsert[]
  readonly subs: readonly MiruroEpisodeSubtitleBuilt[]
  readonly duplicateVariants: readonly string[]
}

/**
 * `hop` segments answer 403 with only a Referer and 206 with Referer plus
 * `Origin` (playback audit), so its rows carry both.
 */
const stagedHeaders = (
  provider: string,
  headers: Readonly<Record<string, string>> | null
): Record<string, string> | null => {
  if (headers === null) return null
  const copy = { ...headers }
  if (provider === 'hop' && copy.Origin === undefined && copy.Referer) {
    try {
      copy.Origin = new URL(copy.Referer).origin
    } catch {
      // unparseable Referer: leave the headers as upstream sent them
    }
  }
  return copy
}

/**
 * Maps the parsed watch structure to `miruro_episode` +
 * `miruro_episode_subtitle` rows.
 *
 * Row key: `(token, episodeNumber, audio, provider, serverName)` — finer than
 * anidev's `(episodeId, provider, audio)` to preserve server-level rows. When
 * the SSR carries the SAME (audio, provider, server) in two tracks (measured:
 * bee/bun share server names across `ssub` and `dub` on dub pages), the FIRST
 * occurrence in SSR order wins (`ssub` comes first: soft subs) and the
 * collision is reported in `duplicateVariants`. `sealedSrc` is
 * `seal(streamUrl)` with the static key: the durable token anidev unseals in
 * its proxy. Extra streams inside one server (rare, 1 per server in the
 * fixtures) are reported the same way.
 */
export const buildMiruroEpisodeRows = (
  watch: MiruroWatchInfo,
  token: string,
  fetchedAt: Date = new Date()
): MiruroEpisodeRows => {
  if (token === '') {
    throw new MiruroParseError(
      'title token missing: without it there is no staging key'
    )
  }
  const rows: MiruroEpisodeInsert[] = []
  const subs: MiruroEpisodeSubtitleBuilt[] = []
  const duplicateVariants = new Set<string>()
  const rowKeys = new Set<string>()
  const subKeys = new Set<string>()

  for (const provider of watch.providers) {
    for (const server of provider.servers) {
      const key = `${provider.audio}|${provider.provider}|${server.server}`
      const stream = server.streams[0]
      if (stream === undefined) continue // embed-only: typed in the parser, no staging row
      if (rowKeys.has(key)) {
        duplicateVariants.add(
          `${provider.audio}/${provider.provider}/${server.server}`
        )
        continue
      }
      rowKeys.add(key)
      if (server.streams.length > 1) {
        duplicateVariants.add(
          `${provider.audio}/${provider.provider}/${server.server}`
        )
      }
      const headers = stagedHeaders(provider.provider, server.headers)
      rows.push({
        token,
        episodeNumber: watch.episodeNumber,
        audio: provider.audio,
        provider: provider.provider,
        serverName: server.server,
        format: stream.format,
        quality: stream.quality,
        headers,
        sealedSrc: sealMiruroUrl(stream.url),
        ...(provider.thumbnailsUrl !== null
          ? {
              thumbnails: {
                url: provider.thumbnailsUrl,
                ...(headers !== null ? { headers } : {}),
              },
            }
          : {}),
        priority: 100,
        fetchedAt,
      })
    }
    for (const subtitle of provider.subtitles) {
      const subKey = `${provider.provider}|${subtitle.language}|${subtitle.url}`
      if (subKeys.has(subKey)) continue // same src in two tracks: identical row, no loss
      subKeys.add(subKey)
      subs.push({
        token,
        episodeNumber: watch.episodeNumber,
        provider: provider.provider,
        language: subtitle.language,
        label: subtitle.label,
        src: subtitle.url,
        fetchedAt,
      })
    }
  }
  return { rows, subs, duplicateVariants: [...duplicateVariants] }
}
