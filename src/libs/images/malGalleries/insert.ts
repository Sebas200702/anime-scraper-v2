import { eq } from 'drizzle-orm'
import { mediaRepository } from '../../../repositories/media.js'
import {
  animeMedia,
  characterMedia,
  staffMedia,
} from '../../../schemas/media.js'
import { isProviderPlaceholderUrl } from '../../../shared/imagePlaceholders.js'
import type { NewMedia } from '../../../types/index.js'
import { db } from '../../db.js'
import {
  ENTITY_TYPE,
  GALLERY_MEDIA_TYPE,
  GALLERY_PRIORITY,
  GALLERY_SOURCE,
  type GalleryKind,
} from './constants.js'
import { galleryImageKey } from './parse.js'

export interface InsertDeps {
  loadExistingSrcs: (kind: GalleryKind, id: number) => Promise<string[]>
  saveMedia: (items: NewMedia[], source: string) => Promise<number>
}

export interface InsertResult {
  /** Images on the gallery page. */
  found: number
  /** Images the entity did not have yet. */
  fresh: number
  inserted: number
}

/** Every `src` the entity already has, whatever its type or source. */
export const loadExistingSrcs = async (
  kind: GalleryKind,
  id: number
): Promise<string[]> => {
  const query =
    kind === 'anime'
      ? db
          .select({ src: animeMedia.src })
          .from(animeMedia)
          .where(eq(animeMedia.animeId, id))
      : kind === 'character'
        ? db
            .select({ src: characterMedia.src })
            .from(characterMedia)
            .where(eq(characterMedia.characterId, id))
        : db
            .select({ src: staffMedia.src })
            .from(staffMedia)
            .where(eq(staffMedia.staffId, id))
  return (await query).map((row) => row.src)
}

const defaultDeps: InsertDeps = {
  loadExistingSrcs,
  saveMedia: (items, source) => mediaRepository.saveMedia(items, source),
}

/**
 * Inserts the gallery images the entity lacks, as `mal` posters at
 * `GALLERY_PRIORITY`. Images already present (compared by `galleryImageKey`)
 * are filtered here, because `saveMedia` would otherwise re-prioritise the
 * existing main image to the gallery priority. Insertion goes through
 * `saveMedia`, so the S1 placeholder detector applies; nothing is overwritten.
 */
export const insertGallery = async (
  kind: GalleryKind,
  id: number,
  images: string[],
  dry: boolean,
  deps: InsertDeps = defaultDeps
): Promise<InsertResult> => {
  const owned = new Set(
    (await deps.loadExistingSrcs(kind, id)).map(galleryImageKey)
  )
  const fresh = images.filter(
    (src) => !isProviderPlaceholderUrl(src) && !owned.has(galleryImageKey(src))
  )
  const result = { found: images.length, fresh: fresh.length, inserted: 0 }
  if (dry || fresh.length === 0) return result

  const items: NewMedia[] = fresh.map((src) => ({
    entityType: ENTITY_TYPE[kind],
    entityId: id,
    mediaType: GALLERY_MEDIA_TYPE,
    src,
    size: null,
    source: GALLERY_SOURCE,
    priority: GALLERY_PRIORITY,
  }))
  result.inserted = await deps.saveMedia(items, GALLERY_SOURCE)
  return result
}
