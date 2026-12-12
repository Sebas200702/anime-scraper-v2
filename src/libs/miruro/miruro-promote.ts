import type { MiruroEpisodeRow } from './miruro-types.js'

/**
 * Deterministic comparator for collapsing multiple `miruro_episode` server rows
 * that share the same `(episodeNumber, provider, audio)` key:
 * 1. lowest `priority` ASC
 * 2. non-null `serverName` preferred
 * 3. newest `fetchedAt` DESC
 * 4. lowest `id` ASC
 */
const compareSourceCandidates = (
  a: MiruroEpisodeRow,
  b: MiruroEpisodeRow
): number => {
  if (a.priority !== b.priority) {
    return a.priority - b.priority
  }
  const aHasServer = a.serverName !== null
  const bHasServer = b.serverName !== null
  if (aHasServer !== bHasServer) {
    return aHasServer ? -1 : 1
  }
  const aTime = a.fetchedAt.getTime()
  const bTime = b.fetchedAt.getTime()
  if (aTime !== bTime) {
    return bTime - aTime
  }
  return a.id - b.id
}

/**
 * Collapses multiple `miruro_episode` server rows sharing the same
 * `(episodeNumber, provider, audio)` into a single deterministic winner per
 * group, matching `episode_source`'s `(episodeId, provider, audio)` unique key.
 */
export const selectBestSourcesPerProviderAudio = (
  rows: readonly MiruroEpisodeRow[]
): MiruroEpisodeRow[] => {
  if (rows.length === 0) return []

  const bestByKey = new Map<string, MiruroEpisodeRow>()
  for (const row of rows) {
    const key = `${row.episodeNumber}\0${row.provider}\0${row.audio}`
    const current = bestByKey.get(key)
    if (current === undefined || compareSourceCandidates(row, current) < 0) {
      bestByKey.set(key, row)
    }
  }

  return Array.from(bestByKey.values()).sort((a, b) => {
    if (a.episodeNumber !== b.episodeNumber) {
      return a.episodeNumber - b.episodeNumber
    }
    if (a.provider !== b.provider) {
      return a.provider < b.provider ? -1 : 1
    }
    if (a.audio !== b.audio) {
      return a.audio < b.audio ? -1 : 1
    }
    return a.id - b.id
  })
}

/**
 * Default provider ranking for Miruro sources (lower number = higher priority
 * in `anidev`'s `ORDER BY priority ASC, id ASC`). `sun` is Miruro's default
 * status provider and rides the verified keeply proxy path, so it wins over
 * secondary providers when a row carries the default priority (100).
 */
export const DEFAULT_SOURCE_PRIORITY = 100

export const MIRURO_PROVIDER_PRIORITY: Readonly<Record<string, number>> = {
  sun: 10,
  hop: 40,
  bee: 50,
  // Demoted while its upstream origin is down (playback audit): it must sort
  // after every other Miruro provider and every direct source.
  knob: 200,
}

/** Spoken language of a Miruro stream: `sub` keeps the Japanese audio, `dub` is English. */
export const MIRURO_AUDIO_LANGUAGE: Readonly<Record<'sub' | 'dub', string>> = {
  sub: 'ja',
  dub: 'en',
}

/**
 * Resolves the effective promotion priority for a Miruro source row.
 * Preserves explicit non-default priorities; applies provider defaults when
 * the staged row still holds {@linkcode DEFAULT_SOURCE_PRIORITY}.
 */
export const resolveEffectivePriority = (
  provider: string,
  stagedPriority: number
): number => {
  if (stagedPriority !== DEFAULT_SOURCE_PRIORITY) {
    return stagedPriority
  }
  return MIRURO_PROVIDER_PRIORITY[provider] ?? stagedPriority
}
