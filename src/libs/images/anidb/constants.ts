/** `cdn-eu.anidb.net` answers 301; the main CDN serves the file directly. */
export const ANIDB_IMAGE_BASE = 'https://cdn.anidb.net/images/main'

/** `character_media.source` value for rows written from AniDB. */
export const ANIDB_SOURCE = 'anidb'

/**
 * Lower preference than MAL (25) and AniList (10): lower number wins, so AniDB
 * art only surfaces when nothing better exists.
 */
export const ANIDB_CHARACTER_PRIORITY = 35

export const anidbCharacterImageUrl = (picture: string): string =>
  `${ANIDB_IMAGE_BASE}/${picture}`
