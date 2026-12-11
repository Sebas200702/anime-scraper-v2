/**
 * GraphQL transport (`graphql.animethemes.moe`), used when the REST API is
 * answering 5xx. `findAnimeByExternalSite` takes a list of MAL ids, and the
 * answer is rebuilt in the REST shape so `parse.ts` stays the only parser.
 */

export const GRAPHQL_URL = 'https://graphql.animethemes.moe/'

export const buildGraphqlQuery = (malIds: number[]): string => {
  const ids = malIds.filter((id) => Number.isInteger(id) && id > 0).join(', ')
  return `{ findAnimeByExternalSite(site: MAL, id: [${ids}]) {
    slug
    resources { edges { node { site externalId link } } }
    animethemes {
      id type sequence
      song { title { romaji native } }
      animethemeentries { id version
        videos { edges { node { id basename resolution audio { basename } } } } }
    }
  } }`
}

type Json = Record<string, unknown>
const obj = (v: unknown): Json =>
  typeof v === 'object' && v ? (v as Json) : {}
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const nodes = (connection: unknown): Json[] =>
  arr(obj(connection).edges).map((e) => obj(obj(e).node))

/** GraphQL answer -> `{ anime: [...] }` in the REST (`include=`) shape. */
export const graphqlToRestShape = (json: unknown): { anime: Json[] } => ({
  anime: arr(obj(obj(json).data).findAnimeByExternalSite).map((raw) => {
    const anime = obj(raw)
    return {
      slug: anime.slug,
      resources: nodes(anime.resources).map((r) => ({
        site: r.site === 'MAL' ? 'MyAnimeList' : r.site,
        external_id: r.externalId,
        link: r.link,
      })),
      animethemes: arr(anime.animethemes).map((t) => {
        const theme = obj(t)
        const title = obj(obj(obj(theme.song).title))
        return {
          id: theme.id,
          type: theme.type,
          sequence: theme.sequence,
          song: { title: title.romaji ?? title.native ?? '' },
          animethemeentries: arr(theme.animethemeentries).map((e) => {
            const entry = obj(e)
            return {
              id: entry.id,
              version: entry.version,
              videos: nodes(entry.videos),
            }
          }),
        }
      }),
    }
  }),
})
