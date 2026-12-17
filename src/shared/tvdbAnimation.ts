/**
 * Un `tvdb_id` mal mapeado puede apuntar a una serie de acción real. Se
 * descarta solo cuando hay géneros y ninguno es anime/animación: sin géneros
 * se conserva el comportamiento anterior para no perder arte legítimo.
 */
export const isTvdbAnimated = (
  genres: { name?: string | null }[] | null | undefined
): boolean => {
  if (!Array.isArray(genres) || genres.length === 0) return true
  return genres.some((genre) => /anime|animation/i.test(genre?.name ?? ''))
}
