/**
 * `entity_id` of a TVDB / TMDB art task. Both providers number movies and
 * series apart, so one number can need two tasks. Stored keys
 * (`<prefix><id>`) keep serving the kind of the anime in their payload.
 *
 * @param owners - Stored `entity_id` -> whether its anime is a movie
 * @returns The key to create, or `null` when a task already covers it
 */
export const artTaskKey = (
  prefix: string,
  id: number,
  movie: boolean,
  owners: ReadonlyMap<string, boolean>
): string | null => {
  const base = `${prefix}${id}`
  const own = `${prefix}${movie ? 'movie' : 'show'}_${id}`
  if (owners.has(own) || owners.get(base) === movie) return null
  // New movie tasks never take the plain key; a show does while it is free.
  return movie || owners.has(base) ? own : base
}
