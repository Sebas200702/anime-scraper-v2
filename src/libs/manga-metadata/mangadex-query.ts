export const MANGADEX_BASE = 'https://api.mangadex.org'
const CONTENT_RATINGS = ['safe', 'suggestive', 'erotica', 'pornographic']

/** Feed query with every content rating (MangaDex hides some by default). */
export const withRatings = (init: Record<string, string>): URLSearchParams => {
  const query = new URLSearchParams(init)
  for (const rating of CONTENT_RATINGS) query.append('contentRating[]', rating)
  return query
}
