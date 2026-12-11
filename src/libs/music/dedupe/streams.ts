/** Un enlace de streaming tal como vive en `music_stream`. */
export interface StreamLink {
  provider: string
  url: string
  external_id: string | null
  country: string | null
}

const SEARCH_PATH = /\/search(?:[/?#]|$)/i
const SEARCH_QUERY = /[?&](?:k|q|query|term|s)=/i

/** Una URL de búsqueda no apunta a un recurso concreto. */
export const isSearchUrl = (url: string): boolean =>
  SEARCH_PATH.test(url) || SEARCH_QUERY.test(url)

/** Mayor es mejor: id externo pesa más que URL directa. */
const score = (link: StreamLink): number =>
  (link.external_id ? 2 : 0) + (isSearchUrl(link.url) ? 0 : 1)

/** El candidato reemplaza al actual solo si es estrictamente mejor. */
export const isBetterStream = (
  candidate: StreamLink,
  current: StreamLink
): boolean => score(candidate) > score(current)
