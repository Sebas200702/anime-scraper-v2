import type { NormalizedMusicSource } from './types.js'

export interface MusicStoredState {
  /** `music_version.version_id` -> owning `music_id`. */
  readonly versionOwner: ReadonlyMap<number, number>
  /** `${song_id}:${resolution}` -> `music_version_id` it is stored under. */
  readonly resolutionVersion: ReadonlyMap<string, number>
}

export interface MusicPersistPlan {
  readonly versions: { musicId: number; version: number; versionId: number }[]
  readonly resolutions: {
    musicVersionId: number
    songId: number
    resolution: string
    audioUrl: string | null
    videoUrl: string | null
  }[]
}

/**
 * Pure: which `music_version` / `music_resolution` rows a resolve may write.
 * A version owned by another track is never reassigned, and a
 * `(song_id, resolution)` already stored under another version is left alone
 * (the table is unique on that pair; the upsert would rewrite it).
 */
export const planMusicPersist = (
  musicId: number,
  sources: readonly NormalizedMusicSource[],
  stored: MusicStoredState
): MusicPersistPlan => {
  const versions: MusicPersistPlan['versions'] = []
  const resolutions: MusicPersistPlan['resolutions'] = []
  const seenVersions = new Set<number>()
  const seenResolutions = new Set<string>()

  for (const source of sources) {
    const { versionId, songId, resolution } = source
    if (source.kind !== 'full') continue
    if (versionId === undefined || songId === undefined) continue
    if (!resolution) continue
    if (!source.audioUrl && !source.videoUrl) continue

    const owner = stored.versionOwner.get(versionId)
    if (owner !== undefined && owner !== musicId) continue

    const key = `${songId}:${resolution}`
    const storedVersion = stored.resolutionVersion.get(key)
    if (storedVersion !== undefined && storedVersion !== versionId) continue
    if (seenResolutions.has(key)) continue

    if (owner === undefined && !seenVersions.has(versionId)) {
      seenVersions.add(versionId)
      versions.push({ musicId, version: source.version ?? 1, versionId })
    }
    seenResolutions.add(key)
    resolutions.push({
      musicVersionId: versionId,
      songId,
      resolution,
      audioUrl: source.audioUrl ?? null,
      videoUrl: source.videoUrl ?? null,
    })
  }
  return { versions, resolutions }
}
