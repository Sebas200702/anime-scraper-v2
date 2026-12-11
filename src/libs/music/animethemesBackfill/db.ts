import { inArray, sql } from 'drizzle-orm'
import { musicResolution, musicVersion } from '../../../schemas/music.js'
import { chunk } from '../../../utils/chunk.js'
import { db } from '../../db.js'
import { planInserts } from './plan.js'
import type { InsertPlan, Match, StoredState, TrackRow } from './types.js'

/** `audio_url`/`video_url` set on at least one resolution of the track. */
const PLAYABLE = sql`EXISTS (
  SELECT 1 FROM music_version v
  JOIN music_resolution r ON r.music_version_id = v.version_id
  WHERE v.music_id = m.id
    AND (coalesce(r.audio_url, '') <> '' OR coalesce(r.video_url, '') <> ''))`

/**
 * Every track of every anime that has at least one unplayable track (the
 * playable ones too: they take part in matching so a theme they already cover
 * is not given to a sibling).
 */
export const loadTracksByAnime = async (): Promise<Map<number, TrackRow[]>> => {
  const res = await db.execute(sql`
    WITH t AS (
      SELECT am.anime_id AS "animeId", m.id, m.type, m.title, am.sequence,
        ${PLAYABLE} AS playable
      FROM anime_music am JOIN music m ON m.id = am.music_id
    )
    SELECT * FROM t WHERE "animeId" IN (
      SELECT "animeId" FROM t GROUP BY "animeId" HAVING bool_or(NOT playable))
    ORDER BY "animeId", id`)
  const byAnime = new Map<number, TrackRow[]>()
  for (const row of res.rows as unknown as TrackRow[]) {
    const list = byAnime.get(row.animeId) ?? []
    list.push(row)
    byAnime.set(row.animeId, list)
  }
  return byAnime
}

/** Counts used for the before/after report. */
export const countPlayable = async (): Promise<{
  playable: number
  total: number
}> => {
  const res = await db.execute(sql`
    SELECT count(*) FILTER (WHERE ${PLAYABLE})::int AS playable,
      count(*)::int AS total FROM music m`)
  return res.rows[0] as unknown as { playable: number; total: number }
}

export interface BackfillWriter {
  plan(matches: Match[]): Promise<InsertPlan>
  write(plan: InsertPlan): Promise<{ versions: number; resolutions: number }>
}

const loadState = async (matches: Match[]): Promise<StoredState> => {
  const entries = matches.flatMap((m) => m.theme.entries)
  const versionIds = [...new Set(entries.map((e) => e.id))]
  const songIds = [
    ...new Set(entries.flatMap((e) => e.videos.map((v) => v.id))),
  ]
  const versionOwner = new Map<number, number>()
  const resolutionKeys = new Set<string>()
  for (const ids of chunk(versionIds, 1000)) {
    const rows = await db
      .select({ id: musicVersion.versionId, musicId: musicVersion.musicId })
      .from(musicVersion)
      .where(inArray(musicVersion.versionId, ids))
    for (const r of rows) versionOwner.set(r.id, r.musicId)
  }
  for (const ids of chunk(songIds, 1000)) {
    const rows = await db
      .select({
        songId: musicResolution.songId,
        res: musicResolution.resolution,
      })
      .from(musicResolution)
      .where(inArray(musicResolution.songId, ids))
    for (const r of rows) resolutionKeys.add(`${r.songId}:${r.res}`)
  }
  return { versionOwner, resolutionKeys }
}

/**
 * Inserts only (`ON CONFLICT DO NOTHING`): never touches `music`, never
 * rewrites an existing version or resolution, so a rerun inserts nothing.
 */
export const createDbWriter = (): BackfillWriter => ({
  plan: async (matches) => planInserts(matches, await loadState(matches)),
  write: async (plan) => {
    let versions = 0
    let resolutions = 0
    await db.transaction(async (tx) => {
      for (const batch of chunk(plan.versions, 500)) {
        const rows = await tx
          .insert(musicVersion)
          .values(batch)
          .onConflictDoNothing({ target: musicVersion.versionId })
          .returning({ id: musicVersion.id })
        versions += rows.length
      }
      for (const batch of chunk(plan.resolutions, 500)) {
        const rows = await tx
          .insert(musicResolution)
          .values(batch)
          .onConflictDoNothing({
            target: [musicResolution.songId, musicResolution.resolution],
          })
          .returning({ id: musicResolution.id })
        resolutions += rows.length
      }
    })
    return { versions, resolutions }
  },
})
