import { inArray } from 'drizzle-orm'
import type { NewMedia } from '../../../types/index.js'
import { type MediaWriter, mediaKey } from './media.js'

/** Real DB writer; imported lazily by scripts so unit tests never touch Postgres. */
export const createDbWriter = async (): Promise<MediaWriter> => {
  const { db } = await import('../../db.js')
  const { mediaRepository } = await import('../../../repositories/media.js')
  const media = await import('../../../schemas/media.js')

  const tables = {
    anime: [media.animeMedia, media.animeMedia.animeId],
    staff: [media.staffMedia, media.staffMedia.staffId],
    producer: [media.producerMedia, media.producerMedia.producerId],
    music: [media.musicMedia, media.musicMedia.musicId],
  } as const

  return {
    async existingKeys(items: NewMedia[]) {
      const keys = new Set<string>()
      for (const [entityType, [table, column]] of Object.entries(tables)) {
        const rows = items.filter((item) => item.entityType === entityType)
        if (rows.length === 0) continue
        const ids = [...new Set(rows.map((row) => row.entityId))]
        const found = await db
          .select({
            entityId: column as typeof media.animeMedia.animeId,
            mediaType: table.mediaType,
            src: table.src,
          })
          .from(table as typeof media.animeMedia)
          .where(inArray(column as typeof media.animeMedia.animeId, ids))
        for (const row of found) {
          keys.add(
            mediaKey({
              entityType: entityType as NewMedia['entityType'],
              entityId: row.entityId,
              mediaType: row.mediaType,
              src: row.src,
              size: null,
            })
          )
        }
      }
      return keys
    },
    save: (items, source) => mediaRepository.saveMedia(items, source),
  }
}
