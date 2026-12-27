import { sql } from 'drizzle-orm'
import { db } from '../libs/db.js'
import type { AnimeThemesProcessorResult } from '../processors/animeThemes.js'
import { anime } from '../schemas/anime.js'
import { animeMusic } from '../schemas/animeRelations.js'
import { artist } from '../schemas/artist.js'
import { music, musicResolution, musicVersion } from '../schemas/music.js'
import { musicArtist } from '../schemas/musicRelations.js'
import { batchUpsert } from '../shared/batchUpsert.js'
import { filterByExistingFk } from '../shared/fkFilter.js'
import { chunk } from '../utils/chunk.js'
import { unique } from '../utils/deduplicate.js'
import { normalizeText } from '../utils/normalize.js'
import { mediaRepository } from './media.js'
import { reconcileMusicTwins } from './musicTwins.js'

import { resolveArtistIds } from '../shared/artistResolver.js'
import type {
  AnimeArtistProcessorResult,
  NewAnimeMusic,
  NewArtist,
  NewMedia,
  NewMusic,
  NewMusicArtist,
  NewMusicResolution,
  NewMusicVersion,
} from '../types/index.js'

/** `anime_external_ids.anime_themes_slug` por anime (el anime debe existir). */
const writeSlugs = async (tx: any, rows: [number, string][]) => {
  for (const batch of chunk(rows, 500)) {
    await tx.execute(sql`
      INSERT INTO anime_external_ids (anime_id, anime_themes_slug, created_at, updated_at)
      SELECT v.anime_id, v.slug, now(), now()
      FROM (VALUES ${sql.join(
        batch.map(([id, slug]) => sql`(${id}::int, ${slug}::text)`),
        sql`, `
      )}) AS v(anime_id, slug)
      ON CONFLICT (anime_id) DO UPDATE
      SET anime_themes_slug = excluded.anime_themes_slug, updated_at = now()
      WHERE anime_external_ids.anime_themes_slug IS DISTINCT FROM excluded.anime_themes_slug
    `)
  }
}

export const animeThemesRepository = {
  /** Guarda slugs resueltos fuera de la hidratación (backfill por MAL id). */
  async saveSlugs(rows: [number, string][]): Promise<void> {
    await writeSlugs(db, rows)
  },
  async saveAnimeThemes(
    musicResults: AnimeThemesProcessorResult[]
  ): Promise<number> {
    const slugs = new Map<number, string>()
    const musics: NewMusic[] = []
    const versions: NewMusicVersion[] = []
    const resolutions: NewMusicResolution[] = []
    const musicArtists: NewMusicArtist[] = []
    const animeMusics: NewAnimeMusic[] = []

    for (const result of musicResults) {
      if (result.musics) musics.push(...result.musics)
      if (result.musicVersions) versions.push(...result.musicVersions)
      if (result.musicResolutions) resolutions.push(...result.musicResolutions)
      if (result.animeMusics) animeMusics.push(...result.animeMusics)
      if (result.animeThemesSlug) {
        slugs.set(result.animeThemesSlug.animeId, result.animeThemesSlug.slug)
      }

      if (result.musicArtists) {
        const artistNames = result.musicArtists
          .map((ma) => ma?.artistName)
          .filter(Boolean)
        const artistMap = await resolveArtistIds(artistNames)

        for (const ma of result.musicArtists) {
          const artistId = artistMap.get(normalizeText(ma?.artistName))
          if (artistId) {
            musicArtists.push({ musicId: ma.musicId, artistId })
          }
        }
      }
    }

    const uMusics = unique(
      musics,
      (m) => `${m.id}:${normalizeText(m.title || '')}`
    )
    const uVersions = unique(versions, (mv) => `${mv.musicId}:${mv.versionId}`)
    const uResolutions = unique(
      resolutions,
      (mr) => `${mr.songId}:${mr.resolution}`
    )
    const uMusicArtists = unique(
      musicArtists,
      (ma) => `${ma.musicId}:${ma.artistId}`
    )
    const uAnimeMusics = unique(
      animeMusics,
      (am) => `${am.animeId}:${am.musicId}`
    )

    // El anime puede no existir todavía en la DB (el listado de Jikan va antes):
    // se filtra y se avisa al manager, que marcará la tarea `skipped` en vez de
    // romper por FK y perder la música.
    const validAnimeMusics = await filterByExistingFk(
      uAnimeMusics,
      (am) => am.animeId,
      anime,
      anime.malId
    )

    await db.transaction(async (tx) => {
      await batchUpsert(music, uMusics, 6, 'music', tx)
      await batchUpsert(musicVersion, uVersions, 4, 'music-versions', tx)
      // `update`: AnimeThemes es la fuente de `sequence`; el merge es COALESCE,
      // así un tema sin número nunca borra el que ya había (ni MAL ni ANN).
      await batchUpsert(animeMusic, validAnimeMusics, 4, 'anime-music', tx, {
        update: true,
        conflictTarget: ['anime_id', 'music_id'],
      })
      // Recuerda el slug por anime: `anime_external_ids.anime_themes_slug`
      // permite re-encolar la hidratación de un anime concreto (backfill).
      const knownAnime = new Set(validAnimeMusics.map((am) => am.animeId))
      await writeSlugs(
        tx,
        [...slugs].filter(([animeId]) => knownAnime.has(animeId))
      )
      // `music_resolution` se **actualiza**, no se ignora: sus URLs se
      // corrigieron (host de audio/vídeo) y las filas viejas quedaron con 404.
      // La identidad es (song_id, resolution), así que el conflicto reescribe
      // las URLs en vez de dejar la fila rota.
      for (const batch of chunk(uResolutions, 6)) {
        await tx
          .insert(musicResolution)
          .values(batch)
          .onConflictDoUpdate({
            target: [musicResolution.songId, musicResolution.resolution],
            set: {
              audioUrl: sql`excluded.audio_url`,
              videoUrl: sql`excluded.video_url`,
              musicVersionId: sql`excluded.music_version_id`,
            },
          })
      }
      await batchUpsert(musicArtist, uMusicArtists, 2, 'music-artists', tx)

      // S6: si MAL/ANN ya habían creado la canción con id reservado, se enlaza
      // esa gemela a la fila real en vez de dejar dos filas del mismo tema.
      const musicById = new Map(uMusics.map((m) => [m.id, m]))
      await reconcileMusicTwins(
        tx,
        validAnimeMusics.flatMap((am) => {
          const m = musicById.get(am.musicId)
          return m
            ? [
                {
                  animeId: am.animeId,
                  id: m.id,
                  type: m.type,
                  title: m.title ?? null,
                },
              ]
            : []
        })
      )
    })

    return uMusics.length
  },

  async saveArtist(
    artistResults: AnimeArtistProcessorResult[]
  ): Promise<number> {
    const artists: NewArtist[] = []
    const artistMedias: NewMedia[] = []

    for (const result of artistResults) {
      if (result.artist) artists.push(result.artist)

      if (result.artistMedias) {
        const artistNames = result.artistMedias.map((am) => am.artistName)
        const artistMap = await resolveArtistIds(artistNames)

        for (const am of result.artistMedias) {
          const artistId = artistMap.get(normalizeText(am.artistName))
          if (artistId) {
            artistMedias.push({
              entityId: artistId,
              entityType: am.entityType as NewMedia['entityType'],
              mediaType: am.mediaType,
              src: am.src,
              size: am.size || 'default',
            })
          }
        }
      }
    }

    const uArtists = unique(artists, (a) => normalizeText(a.name))
    const uMedia = unique(
      artistMedias,
      (m) => `${m.entityId}:${m.entityType}:${m.mediaType}:${m.src}:${m.size}`
    )

    await db.transaction(async (tx) => {
      await batchUpsert(artist, uArtists, 3, 'artists', tx)

      // `artist.mal_id` referencia `staff.mal_id` y `batchUpsert` hace
      // `DO NOTHING`: los artistas creados por nombre (desde las performances)
      // nunca recibían su id MAL aunque la ficha de la persona lo traiga.
      //
      // La FK exige que la persona exista en `staff`, así que se inserta como
      // persona suelta (los cantantes/grupos no aparecen en la ficha de
      // ningún anime: no tienen fila en `anime_staff` y no ensucian el
      // reparto de staff de ninguna serie).
      const withMal = uArtists.filter(
        (a): a is typeof a & { malId: number } =>
          typeof a.malId === 'number' && a.malId > 0
      )
      for (const batch of chunk(withMal, 500)) {
        // Padre primero: la FK de `artist.mal_id` apunta a `staff.mal_id`.
        const persons = unique(
          batch.map((a) => ({ malId: a.malId, name: a.name })),
          (p) => `${p.malId}`
        )
        await tx.execute(sql`
          INSERT INTO staff (mal_id, name)
          SELECT v.mal_id, v.name
          FROM (VALUES ${sql.join(
            persons.map((p) => sql`(${p.malId}::int, ${p.name}::text)`),
            sql`, `
          )}) AS v(mal_id, name)
          ON CONFLICT (mal_id) DO NOTHING
        `)

        const values = sql.join(
          batch.map((a) => sql`(${a.malId}::int, ${a.name}::text)`),
          sql`, `
        )
        await tx.execute(sql`
          UPDATE artist a
          SET mal_id = v.mal_id
          FROM (VALUES ${values}) AS v(mal_id, name)
          -- Normalizado: las performances y la ficha del artista pueden
          -- diferir en mayúsculas o espacios ("Beat Crusaders" vs
          -- "BEAT CRUSADERS").
          WHERE lower(trim(a.name)) = lower(trim(v.name))
            AND a.merged_into IS NULL
            AND a.mal_id IS DISTINCT FROM v.mal_id
            AND EXISTS (SELECT 1 FROM staff s WHERE s.mal_id = v.mal_id)
        `)
      }

      await mediaRepository.saveMedia(uMedia, 'animethemes')
    })

    return uArtists.length
  },
}
