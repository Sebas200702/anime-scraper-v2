/**
 * GraphQL documents for the AniList image backfill. Ids are sorted so the same
 * batch always produces the same cache key.
 */

export interface GraphqlRequest {
  query: string
  variables: Record<string, unknown>
}

const sortedIds = (ids: number[]): number[] =>
  [...new Set(ids)].sort((a, b) => a - b)

export const characterImagesQuery = (ids: number[]): GraphqlRequest => ({
  query:
    'query($ids:[Int]){Page(page:1,perPage:50){characters(id_in:$ids){id image{large}}}}',
  variables: { ids: sortedIds(ids) },
})

/** `voiceActorRoles` is null inside `Page`: one aliased `Character(id)` each. */
export const voiceActorsQuery = (ids: number[]): string => {
  const fields =
    'id media(perPage:25,sort:POPULARITY_DESC){edges{voiceActorRoles{voiceActor{id name{full native alternative} image{large} languageV2}}}}'
  const aliases = sortedIds(ids).map(
    (id) => `c${id}:Character(id:${id}){${fields}}`
  )
  return `query{${aliases.join(' ')}}`
}

export const mediaStaffQuery = (
  animeAnilistId: number,
  page: number
): GraphqlRequest => ({
  query:
    'query($id:Int,$page:Int){Media(id:$id){id staff(page:$page,perPage:25){pageInfo{hasNextPage} edges{role node{id name{full native alternative} image{large}}}}}}',
  variables: { id: animeAnilistId, page },
})

export const mangaImagesQuery = (ids: number[]): GraphqlRequest => ({
  query:
    'query($ids:[Int]){Page(page:1,perPage:50){media(id_in:$ids,type:MANGA){id coverImage{extraLarge large} bannerImage}}}',
  variables: { ids: sortedIds(ids) },
})
