/**
 * Wikidata pictures of due artists that AnimeThemes left without one, found by
 * their stored MusicBrainz id (only confirmed matches have one).
 */
import { sql } from 'drizzle-orm'
import { mediaRepository } from '../../../repositories/media.js'
import type { NewMedia } from '../../../types/index.js'
import type { db as Database } from '../../db.js'
import type { SparqlClient } from '../../images/wikidata/client.js'
import { createCommonsPost } from '../../images/wikidata/photos/commons.js'
import {
  type CreditSink,
  type CreditedMedia,
  saveCredited,
} from '../../images/wikidata/photos/credit.js'
import {
  type CommonsPost,
  type Subject,
  findPhotos,
} from '../../images/wikidata/photos/find.js'
import {
  hasCreditColumns,
  insertCredited,
} from '../../images/wikidata/photos/store.js'

export interface PhotoDeps extends Omit<CreditSink, 'plain'> {
  subjects: (ids: number[]) => Promise<Subject[]>
  sparql: Pick<SparqlClient, 'query'>
  post: CommonsPost
  save: (rows: NewMedia[]) => Promise<number>
}

export const newArtistPhotos = async (
  ids: number[],
  { subjects, sparql, post, save, columns, credited }: PhotoDeps,
  deadline?: number
) => {
  const open = await subjects(ids)
  const { photos, asked } = await findPhotos(
    open,
    { sparql, post, by: 'P434' },
    deadline
  )
  const rows: CreditedMedia[] = photos.map(({ id, name, ...photo }) => ({
    ...photo,
    entityType: 'artist',
    entityId: id,
    mediaType: 'poster',
    size: null,
    source: 'wikidata',
    priority: 50,
  }))
  const done = new Set(asked)
  return {
    filled: await saveCredited(rows, { columns, plain: save, credited }),
    again: open.map((s) => s.id).filter((id) => !done.has(id)),
  }
}

export const photoDeps = (
  db: typeof Database,
  sparql: Pick<SparqlClient, 'query'>,
  until?: () => number
): PhotoDeps => ({
  async subjects(ids) {
    if (!ids.length) return []
    const found = await db.execute(sql`SELECT a.id, a.name, e.musicbrainz_id
      FROM artist a JOIN artist_external_ids e ON e.artist_id = a.id
      WHERE e.musicbrainz_id IS NOT NULL AND a.id IN ${ids}
        AND to_jsonb(a)->>'merged_into' IS NULL AND NOT EXISTS (
          SELECT 1 FROM artist_media m WHERE m.artist_id = a.id)
      ORDER BY a.id`)
    return found.rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      item: String(r.musicbrainz_id),
    }))
  },
  sparql,
  post: createCommonsPost(undefined, until),
  save: (rows) => mediaRepository.saveMedia(rows, 'wikidata'),
  columns: () => hasCreditColumns(db, 'artist_media'),
  credited: (rows) => insertCredited(db, 'artist_media', rows),
})
