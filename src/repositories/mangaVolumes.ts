import { and, eq, gt, inArray, sql } from 'drizzle-orm'
import type { db } from '../libs/db.js'
import {
  type StoredVolumeRow,
  type VolumeChange,
  placeVolumes,
} from '../libs/manga-metadata/index.js'
import { manga } from '../schemas/manga.js'
import { mangaChapterInfo } from '../schemas/mangaMetadata.js'
import { chunk } from '../utils/chunk.js'

type Executor = Pick<typeof db, 'select' | 'execute'>

/** A change of one stored chapter, with the volume it had. */
export interface StoredVolumeChange extends VolumeChange {
  readonly mangaId: number
  readonly before: string | null
}

/** Works out, without writing, the volumes that change in these works. */
export const findVolumeChanges = async (
  executor: Executor,
  mangaIds: readonly number[]
): Promise<StoredVolumeChange[]> => {
  if (mangaIds.length === 0) return []
  const stored = await executor
    .select({
      mangaId: mangaChapterInfo.mangaId,
      number: mangaChapterInfo.number,
      volume: mangaChapterInfo.volume,
      sources: mangaChapterInfo.sources,
    })
    .from(mangaChapterInfo)
    .where(inArray(mangaChapterInfo.mangaId, [...mangaIds]))
  const finished = await executor
    .select({ id: manga.malId, volumes: manga.volumes })
    .from(manga)
    .where(
      and(
        inArray(manga.malId, [...mangaIds]),
        eq(manga.status, 'finished'),
        gt(manga.volumes, 0)
      )
    )
  const totals = new Map(finished.map(({ id, volumes }) => [id, volumes]))
  const works = new Map<number, StoredVolumeRow[]>()
  for (const { mangaId, ...row } of stored) {
    const rows = works.get(mangaId)
    if (rows) rows.push(row)
    else works.set(mangaId, [row])
  }
  return [...works].flatMap(([mangaId, rows]) => {
    const before = new Map(rows.map(({ number, volume }) => [number, volume]))
    return placeVolumes(rows, totals.get(mangaId) ?? null).map((change) => ({
      ...change,
      mangaId,
      before: before.get(change.number) ?? null,
    }))
  })
}

/** Writes the changes; `updated_at` moves so an export carries them. */
export const saveVolumeChanges = async (
  executor: Executor,
  changes: readonly StoredVolumeChange[]
): Promise<void> => {
  for (const batch of chunk([...changes], 5_000)) {
    const rows = JSON.stringify(
      batch.map(({ mangaId, number, volume, sources }) => ({
        manga_id: mangaId,
        number,
        volume,
        sources,
      }))
    )
    await executor.execute(sql`
      UPDATE manga_chapter_info t
      SET volume = s.volume, sources = s.sources, updated_at = now()
      FROM jsonb_to_recordset(${rows}::jsonb)
        AS s(manga_id int, number numeric, volume numeric, sources text[])
      WHERE t.manga_id = s.manga_id AND t.number = s.number
    `)
  }
}
