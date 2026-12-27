/**
 * TMDB id listed by a TVDB record. The remote id carries no kind, so it is the
 * kind of the record that lists it: read the one the anime type implies.
 */
const TVDB_BASE = 'https://api4.thetvdb.com/v4'

export const tvdbExtendedUrl = (tvdbId: number, type: string | null) =>
  `${TVDB_BASE}/${type === 'Movie' ? 'movies' : 'series'}/${tvdbId}/extended`

export const tmdbRemoteId = (
  remoteIds: { sourceName?: string; id?: string | number }[]
): number | null => {
  const found = remoteIds.find(
    (remote) =>
      /themoviedb(\.com)?$/i.test(remote.sourceName?.trim() ?? '') &&
      Number.isFinite(Number(remote.id))
  )
  return found ? Number(found.id) : null
}
