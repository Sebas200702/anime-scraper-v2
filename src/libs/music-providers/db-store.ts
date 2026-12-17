import { asc, eq, inArray } from 'drizzle-orm'
import { animeMusic } from '../../schemas/animeRelations.js'
import { artist } from '../../schemas/artist.js'
import { music, musicResolution, musicVersion } from '../../schemas/music.js'
import { musicArtist } from '../../schemas/musicRelations.js'
import { animeThemesRepository } from '../../repositories/animeThemes.js'
import { normalizeMusicType } from '../../shared/vocabulary/index.js'
import { db as defaultDb } from '../db.js'
import { planMusicPersist } from './persist-plan.js'
import type { MusicStore } from './registry.js'

type Db = typeof defaultDb
type SaveThemes = typeof animeThemesRepository.saveAnimeThemes

/**
 * Postgres-backed `MusicStore`.
 *
 * Writes go through `animeThemesRepository.saveAnimeThemes`, the same upsert
 * the AnimeThemes ingestion uses (`music_resolution` is unique on
 * `(song_id, resolution)`, so a conflict rewrites the URLs, never duplicates).
 */
export const createMusicDbStore = (
  db: Db = defaultDb,
  saveAnimeThemes: SaveThemes = (results) =>
    animeThemesRepository.saveAnimeThemes(results)
): MusicStore => ({
  async loadLookup(musicId) {
    const [track] = await db
      .select({
        title: music.title,
        type: music.type,
        duration: music.duration,
      })
      .from(music)
      .where(eq(music.id, musicId))
      .limit(1)
    if (!track) return { status: 'missing' }
    const type = normalizeMusicType(track.type)
    if (!type) return { status: 'unresolvable' }

    const [link] = await db
      .select({ animeId: animeMusic.animeId, sequence: animeMusic.sequence })
      .from(animeMusic)
      .where(eq(animeMusic.musicId, musicId))
      .orderBy(asc(animeMusic.animeId))
      .limit(1)
    if (!link) return { status: 'unresolvable' }

    const artists = await db
      .select({ name: artist.name })
      .from(musicArtist)
      .innerJoin(artist, eq(artist.id, musicArtist.artistId))
      .where(eq(musicArtist.musicId, musicId))

    return {
      status: 'found',
      lookup: {
        musicId,
        animeMalId: link.animeId,
        title: track.title ?? '',
        type,
        ...(link.sequence !== null ? { sequence: link.sequence } : {}),
        artists: artists.map((row) => row.name),
        ...(track.duration ? { durationMs: track.duration * 1000 } : {}),
      },
    }
  },

  async persist(musicId, sources) {
    const versionIds = [
      ...new Set(sources.flatMap((s) => (s.versionId ? [s.versionId] : []))),
    ]
    const songIds = [
      ...new Set(sources.flatMap((s) => (s.songId ? [s.songId] : []))),
    ]
    if (versionIds.length === 0 || songIds.length === 0) return

    const versionRows = await db
      .select({ id: musicVersion.versionId, musicId: musicVersion.musicId })
      .from(musicVersion)
      .where(inArray(musicVersion.versionId, versionIds))
    const resolutionRows = await db
      .select({
        songId: musicResolution.songId,
        resolution: musicResolution.resolution,
        versionId: musicResolution.musicVersionId,
      })
      .from(musicResolution)
      .where(inArray(musicResolution.songId, songIds))

    const plan = planMusicPersist(musicId, sources, {
      versionOwner: new Map(versionRows.map((r) => [r.id, r.musicId])),
      resolutionVersion: new Map(
        resolutionRows.map((r) => [`${r.songId}:${r.resolution}`, r.versionId])
      ),
    })
    if (plan.versions.length === 0 && plan.resolutions.length === 0) return

    await saveAnimeThemes([
      {
        musics: [],
        animeMusics: [],
        musicArtists: [],
        musicVersions: plan.versions,
        musicResolutions: plan.resolutions,
      },
    ])
  },
})
