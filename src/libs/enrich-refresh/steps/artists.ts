/**
 * `images:artists`. Matching needs every artist and the whole AnimeThemes
 * catalog; only the writes are limited to the due ones.
 */
import { sql } from 'drizzle-orm'
import { mediaRepository } from '../../../repositories/media.js'
import type { db as Database } from '../../db.js'
import { loadArtists } from '../../images/artists/animethemes.js'
import { runArtists } from '../../images/artists/run.js'
import * as store from '../../images/artists/store.js'
import type { Step } from '../types.js'
import { idsOf } from './shared.js'

export const artistImagesStep = (
  db: typeof Database,
  pages: () => Promise<string>
): Step => ({
  name: 'images:artists',
  intervalDays: 90,
  batch: Number.MAX_SAFE_INTEGER,
  candidates: () =>
    idsOf(
      db,
      sql`SELECT a.id FROM artist a
        WHERE to_jsonb(a)->>'merged_into' IS NULL AND NOT EXISTS (
          SELECT 1 FROM artist_media m WHERE m.artist_id = a.id)
        ORDER BY a.id`
    ),
  async run(ids) {
    const due = new Set(ids)
    const dir = await pages()
    let filled = 0
    await runArtists(
      {
        dry: false,
        limit: Number.POSITIVE_INFINITY,
        refresh: false,
        steps: ['ids', 'images', 'links'],
      },
      {
        at: () => loadArtists(dir),
        artists: store.loadArtistRows,
        staff: store.loadStaffRows,
        externalIds: store.loadExternalIds,
        media: store.loadArtistMedia,
        writeIds: async (writes) => {
          const inserts = writes.inserts.filter((r) => due.has(r.artistId))
          const updates = writes.updates.filter((r) => due.has(r.artistId))
          filled += inserts.length + updates.length
          await store.writeExternalIds({ inserts, updates })
        },
        writeImages: async (rows) => {
          const saved = await mediaRepository.saveMedia(
            rows.filter((r) => due.has(r.entityId)),
            'animethemes'
          )
          filled += saved
          return saved
        },
        writeLinks: async (links) => {
          const done = await store.writeLinks(
            links.filter((l) => due.has(l.artistId))
          )
          filled += done.length
          return done
        },
        // Undo files are for watched runs; a container would lose them.
        save: async () => {},
        log: () => {},
      }
    )
    return { filled }
  },
})
