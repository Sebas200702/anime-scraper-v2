import {
  type TypesOf,
  dbTypesOf,
} from '../libs/images/artworkRefill/mediaTypes.js'
import type { ArtworksProcessorResult, NewMedia } from '../types/index.js'
import { mediaRepository } from './media.js'

/** `borrowed`: franchise series art, only for the types a movie lacks. */
type Result = ArtworksProcessorResult & { borrowed?: boolean }

export const tvdbSeriesArtworksRepository = {
  async upsertTvdbSeriesArtworksBatch(
    tvdbSeriesArtworkEntries: NewMedia[]
  ): Promise<number> {
    try {
      // La media vive por entidad y sin índice único en el DDL: el router
      // descarta lo ya presente, así que re-ejecutar no duplica.
      return await mediaRepository.saveMedia(tvdbSeriesArtworkEntries, 'tvdb')
    } catch (e) {
      // Re-lanzar (ver `saveData`): un fallo de escritura no puede contar como
      // tarea completada.
      console.error('Failed to upsert TVDB series artworks batch:', e)
      throw e
    }
  },
  async saveTvdbSeriesArtworks(
    tvdbSeriesArtworkResults: Result[],
    deps: {
      typesOf: TypesOf
      save: (items: NewMedia[]) => Promise<unknown>
    } = {
      typesOf: dbTypesOf,
      save: (items) => this.upsertTvdbSeriesArtworksBatch(items),
    }
  ): Promise<number> {
    const results = tvdbSeriesArtworkResults.filter((r) => r?.artworks)
    const has = await deps.typesOf([
      ...new Set(
        results
          .filter((r) => r.borrowed)
          .flatMap((r) => r.artworks.map((a) => a.entityId))
      ),
    ])
    const artworks = results.flatMap((r) =>
      r.borrowed
        ? r.artworks.filter((a) => !has.get(a.entityId)?.has(a.mediaType))
        : r.artworks
    )
    const saved = await deps.save(artworks)
    return typeof saved === 'number' ? saved : artworks.length
  },
}
