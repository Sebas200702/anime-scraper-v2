import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { db } from '../src/libs/db.js'
import { enrichAnimeEpisodesFromAniZip } from '../src/libs/episodes/anizip-enrich.js'
import { anilistMangaLinkRepository } from '../src/repositories/anilistMangaLink.js'
import { malCharactersRepository } from '../src/repositories/malCharacters.js'
import { malHtmlRepository } from '../src/repositories/malHtml.js'
import { malMangaRepository } from '../src/repositories/malManga.js'
import { malPersonRepository } from '../src/repositories/malPerson.js'
import { mediaRepository } from '../src/repositories/media.js'
import { musicMetaRepository } from '../src/repositories/musicMeta.js'
import { fetchMalPerson } from '../src/services/malPerson.js'

const MAL = 'https://cdn.myanimelist.net'
const AL = 'https://s4.anilist.co/file/anilistcdn'
const QUESTION = `${MAL}/images/questionmark_23.gif?s=q`
const ICON = `${MAL}/img/sp/icon/apple-touch-icon-256.png`
const REAL = `${MAL}/images/characters/9/72533.jpg`
const REAL_VA = `${MAL}/images/voiceactors/1/54602.jpg`

const dialect = new PgDialect()
const executed: { sql: string; params: unknown[] }[] = []
const inserted: { values: unknown }[] = []

/** Resultado "vacío" encadenable: acepta cualquier método y se espera a `[]`. */
const emptyChain = (): unknown =>
  new Proxy(() => undefined, {
    get: (_t, prop) =>
      prop === 'then'
        ? (resolve: (v: unknown) => void) => resolve([])
        : emptyChain,
    apply: () => emptyChain(),
  })

const mediaInsert = () => ({
  values: (values: unknown) => {
    inserted.push({ values })
    const result = {
      returning: async () =>
        Array.isArray(values) ? values.map((_, i) => ({ id: i + 1 })) : [],
      then: (resolve: (v: unknown) => void) => resolve([]),
    }
    return { ...result, onConflictDoNothing: () => result }
  },
})

const params = () => executed.flatMap((q) => q.params)
const insertedValues = () => inserted.flatMap((i) => [i.values].flat())

// Se reemplazan los métodos por asignación directa (no `spyOn`): otro test del
// repo registra un `mock.module` global de `libs/db.js` y `spyOn` no soporta
// esas propiedades; así este archivo funciona con o sin ese mock.
const target = db as unknown as Record<string, unknown>
const original: Record<string, unknown> = {}
const patch = (name: string, impl: unknown) => {
  original[name] = target[name]
  target[name] = impl
}

beforeEach(() => {
  executed.length = 0
  inserted.length = 0
  patch('execute', async (q: SQL) => {
    const built = dialect.sqlToQuery(q)
    executed.push({ sql: built.sql, params: built.params })
    // `saveMangaLinks` solo sigue si el enlace quedó hecho (RETURNING manga_id).
    return {
      rows: built.sql.includes('RETURNING manga_id')
        ? [{ manga_id: 1 }, { manga_id: 2 }]
        : [],
      rowCount: 0,
    }
  })
  patch('insert', () => mediaInsert())
  patch('select', () => emptyChain())
  patch('transaction', async (fn: (tx: unknown) => Promise<unknown>) => fn(db))
})

afterEach(() => {
  for (const [name, fn] of Object.entries(original)) target[name] = fn
})

describe('mediaRepository.saveMedia (S1)', () => {
  test('descarta placeholders y guarda la imagen real (comportamiento previo intacto)', async () => {
    const saved = await mediaRepository.saveMedia(
      [
        {
          entityType: 'character',
          entityId: 1,
          mediaType: 'poster',
          src: QUESTION,
          size: null,
        },
        {
          entityType: 'anime',
          entityId: 2,
          mediaType: 'poster',
          src: `${AL}/media/anime/cover/medium/default.jpg`,
          size: null,
        },
        {
          entityType: 'character',
          entityId: 1,
          mediaType: 'poster',
          src: REAL,
          size: null,
        },
      ],
      'anilist'
    )
    expect(saved).toBe(1)
    const rows = insertedValues() as {
      characterId?: number
      src: string
      source: string
      priority: number
    }[]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      characterId: 1,
      src: REAL,
      mediaType: 'poster',
      source: 'anilist',
    })
  })

  test('todo placeholders: no toca la DB', async () => {
    expect(
      await mediaRepository.saveMedia(
        [
          {
            entityType: 'staff',
            entityId: 1,
            mediaType: 'poster',
            src: ICON,
            size: null,
          },
        ],
        'mal'
      )
    ).toBe(0)
    expect(executed).toHaveLength(0)
    expect(inserted).toHaveLength(0)
  })
})

describe('writers que no pasan por saveMedia (S1)', () => {
  test('malHtml.saveMalCharacters: character_media y staff_media sin placeholders', async () => {
    await malHtmlRepository.saveMalCharacters([
      {
        characters: [],
        staff: [],
        animeCharacters: [],
        animeStaff: [],
        characterVoiceActors: [],
        voiceActorStaff: [],
        characterMedia: [
          { entityId: 1, src: QUESTION, mediaType: 'poster' },
          { entityId: 2, src: REAL, mediaType: 'poster' },
        ],
        staffMedia: [
          { entityId: 3, src: ICON, mediaType: 'poster' },
          { entityId: 4, src: REAL_VA, mediaType: 'poster' },
        ],
        animeFavorites: [],
        animeTaxonomy: { genres: [], themes: [], demographics: [] },
        animeRelations: [],
        animeCompanies: [],
        themes: [],
      } as never,
    ])
    const rows = insertedValues() as { src: string }[]
    expect(rows.map((r) => r.src).sort()).toEqual([REAL, REAL_VA].sort())
  })

  test('malPerson: a person id never writes anything about a character', async () => {
    await malPersonRepository.saveMalPerson([
      {
        kind: 'character',
        id: 71,
        name: 'Kawakami, Tomoko',
        givenName: null,
        familyName: null,
        nativeName: '河上 とも子',
        about: 'Voice actress',
        birthday: null,
        imageUrl: REAL,
        alternativeNames: ['Shouko Kawachi'],
      },
    ] as never)
    expect(executed.map((q) => q.sql).join()).not.toContain('character')
  })

  test('fetchMalPerson: a character task asks MAL nothing', async () => {
    await expect(
      fetchMalPerson({ payload: { personId: 71, kind: 'character' } } as never)
    ).rejects.toThrow('person_id_is_not_a_character_id')
  })

  test('malPerson.saveMalPerson: retratos placeholder no se insertan', async () => {
    const person = (
      kind: 'staff' | 'character',
      id: number,
      imageUrl: string | null
    ) => ({
      kind,
      id,
      name: `n${id}`,
      givenName: null,
      familyName: null,
      nativeName: null,
      about: null,
      birthday: null,
      imageUrl,
      alternativeNames: [],
    })
    await malPersonRepository.saveMalPerson([
      person('staff', 1, ICON),
      person('staff', 2, REAL_VA),
    ] as never)
    const media = executed.filter((q) =>
      /INSERT INTO (staff|character)_media/.test(q.sql)
    )
    const srcs = media.flatMap((q) =>
      q.params.filter((p) => typeof p === 'string')
    )
    expect(srcs).toEqual([REAL_VA])
  })

  test('malCharacters.saveMalCharacters: retratos de personaje y de seiyuu', async () => {
    await malCharactersRepository.saveMalCharacters([
      {
        animeId: 1,
        characters: [
          {
            animeId: 1,
            characterId: 1,
            name: 'A',
            nativeName: null,
            role: 'Main',
            favourites: 0,
            image: QUESTION,
          },
          {
            animeId: 1,
            characterId: 2,
            name: 'B',
            nativeName: null,
            role: 'Main',
            favourites: 0,
            image: REAL,
          },
        ],
        voiceActors: [
          {
            animeId: 1,
            characterId: 1,
            staffId: 10,
            name: 'V1',
            language: 'Japanese',
            image: QUESTION,
          },
          {
            animeId: 1,
            characterId: 2,
            staffId: 11,
            name: 'V2',
            language: 'Japanese',
            image: REAL_VA,
          },
        ],
      } as never,
    ])
    const media = executed.filter((q) =>
      /INSERT INTO (staff|character)_media/.test(q.sql)
    )
    const srcs = media.flatMap((q) =>
      q.params.filter((p) => typeof p === 'string')
    )
    expect(srcs.sort()).toEqual([REAL, REAL_VA].sort())
  })

  test('malManga.saveMalManga: portada placeholder fuera, real dentro', async () => {
    await malMangaRepository.saveMalManga([
      {
        manga: { malId: 7, title: 't' },
        synonyms: [],
        genres: [],
        themes: [],
        demographics: [],
        producers: [],
        relations: [],
        externalLinks: [],
        media: [
          {
            mangaId: 7,
            mediaType: 'cover',
            src: `${MAL}/images/na.gif`,
            size: 'large',
          },
          {
            mangaId: 7,
            mediaType: 'cover',
            src: `${MAL}/images/manga/1/1.jpg`,
            size: 'medium',
          },
        ],
      } as never,
    ])
    const media = executed.find((q) =>
      q.sql.includes('INSERT INTO manga_media')
    )
    expect(media?.params).toEqual([
      7,
      'cover',
      `${MAL}/images/manga/1/1.jpg`,
      'medium',
    ])
  })

  test('anilistMangaLink.saveMangaLinks: banner default.jpg no se inserta', async () => {
    await anilistMangaLinkRepository.saveMangaLinks([
      {
        malId: 1,
        anilistId: 11,
        country: null,
        banner: `${AL}/manga/banner/default.jpg`,
      },
      {
        malId: 2,
        anilistId: 12,
        country: null,
        banner: `${AL}/manga/banner/b2-real.jpg`,
      },
    ] as never)
    const banner = executed.find((q) =>
      q.sql.includes('INSERT INTO manga_media')
    )
    expect(banner?.params).toContain(`${AL}/manga/banner/b2-real.jpg`)
    expect(banner?.params).not.toContain(`${AL}/manga/banner/default.jpg`)
  })

  test('musicMeta.saveMusicMeta: portada placeholder no se inserta', async () => {
    await musicMetaRepository.saveMusicMeta([
      {
        musicId: 1,
        title: 't',
        artist: null,
        album: null,
        durationSeconds: null,
        releaseDate: null,
        covers: [
          { src: `${MAL}/images/na_series.gif`, size: 'medium' },
          { src: 'https://is1.mzstatic.com/real.jpg', size: 'large' },
        ],
      },
    ])
    const cover = executed.find((q) =>
      q.sql.includes('INSERT INTO music_media')
    )
    expect(cover?.params).toEqual([
      1,
      'https://is1.mzstatic.com/real.jpg',
      'large',
    ])
  })

  test('anizip-enrich: thumbnail placeholder no se inserta (real sí)', async () => {
    const batches: Record<string, unknown>[][] = []
    const mockDb = {
      select: (fields: Record<string, unknown>) => ({
        from: () => ({
          where: async () =>
            'from' in fields
              ? [{ from: new Date('2026-07-01'), to: new Date('2026-12-25') }]
              : [
                  {
                    id: 101,
                    number: 1,
                    title: 'E1',
                    synopsis: 's',
                    aired: '2026-09-20',
                    duration: '24 min',
                  },
                  {
                    id: 102,
                    number: 2,
                    title: 'E2',
                    synopsis: 's',
                    aired: '2026-09-27',
                    duration: '24 min',
                  },
                ],
        }),
      }),
      update: () => ({ set: () => ({ where: async () => undefined }) }),
      insert: () => ({
        values: (vals: Record<string, unknown>[]) => {
          batches.push(vals)
          return {
            onConflictDoNothing: () => ({
              returning: async () => vals.map((_, i) => ({ id: i })),
            }),
          }
        },
      }),
    }
    const ep = (n: number, image: string) => ({
      title: { en: `E${n}` },
      overview: 's',
      airDate: n === 1 ? '2026-09-20' : '2026-09-27',
      runtime: 24,
      image,
    })
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          episodes: {
            '1': ep(1, `${MAL}/images/na.gif`),
            '2': ep(2, 'https://cdn.example.com/2.jpg'),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch
    const result = await enrichAnimeEpisodesFromAniZip(mockDb as never, 21, {
      fetchImpl,
    })
    expect(result.insertedThumbnails).toBe(1)
    expect(batches.flat().map((b) => b.src)).toEqual([
      'https://cdn.example.com/2.jpg',
    ])
  })
})
