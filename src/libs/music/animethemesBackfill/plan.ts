import type {
  InsertPlan,
  Match,
  ResolutionRow,
  StoredState,
  VersionRow,
} from './types.js'

/**
 * Turns matches into the rows still missing, given what is stored. Pure:
 * rerunning with the stored state updated yields an empty plan. A version
 * (AnimeThemes entry id) owned by another track is never reassigned; that
 * track is reported as a conflict instead.
 */
export const planInserts = (
  matches: Match[],
  stored: StoredState
): InsertPlan => {
  const versions: VersionRow[] = []
  const resolutions: ResolutionRow[] = []
  const tracks = new Set<number>()
  const conflicts = new Set<number>()
  const seenVersions = new Set<number>()
  const seenResolutions = new Set<string>()

  for (const { trackId, theme } of matches) {
    const owned = theme.entries.some((e) => {
      const owner = stored.versionOwner.get(e.id)
      return owner !== undefined && owner !== trackId
    })
    if (owned) {
      conflicts.add(trackId)
      continue
    }
    for (const entry of theme.entries) {
      if (!stored.versionOwner.has(entry.id) && !seenVersions.has(entry.id)) {
        seenVersions.add(entry.id)
        versions.push({
          musicId: trackId,
          version: entry.version,
          versionId: entry.id,
        })
      }
      for (const video of entry.videos) {
        const key = `${video.id}:${video.resolution}`
        if (stored.resolutionKeys.has(key) || seenResolutions.has(key)) continue
        seenResolutions.add(key)
        tracks.add(trackId)
        resolutions.push({
          musicVersionId: entry.id,
          songId: video.id,
          resolution: video.resolution,
          audioUrl: video.audioUrl,
          videoUrl: video.videoUrl,
        })
      }
    }
  }
  return {
    versions,
    resolutions,
    tracks: [...tracks],
    conflicts: [...conflicts],
  }
}
