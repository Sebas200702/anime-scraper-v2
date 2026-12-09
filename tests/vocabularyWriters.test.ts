import { describe, expect, test } from 'bun:test'
import { processAnimeThemes } from '../src/processors/animeThemes.js'
import {
  processAnimeCharacters,
  processAnimeDetails,
} from '../src/processors/jikanRelations.js'
import { processMalCharacters } from '../src/processors/malHtml.js'
import { processMalManga } from '../src/processors/malManga.js'
import type { ScrapingTask } from '../src/types/index.js'

/** Los escritores pasan por los normalizadores de `shared/vocabulary` (S5). */
const task = (animeId: number) =>
  ({ payload: { animeId } }) as unknown as ScrapingTask

describe('Jikan: relaciones y roles', () => {
  const details = (relations: unknown[]) =>
    ({
      data: {
        mal_id: 1,
        title: 'A',
        trailer: {},
        images: {},
        titles: [],
        aired: {},
        broadcast: {},
        genres: [],
        explicit_genres: [],
        demographics: [],
        themes: [],
        producers: [],
        relations,
      },
    }) as never

  test('normaliza el tipo y descarta auto-relaciones', () => {
    const result = processAnimeDetails(
      details([
        { relation: 'Side story', entry: [{ mal_id: 2 }, { mal_id: 1 }] },
        { relation: 'Sequel', entry: [{ mal_id: 3 }] },
      ]),
      task(1)
    )
    expect(result.animeRelatedAnime).toEqual([
      { animeId: 1, relatedAnimeId: 2, relationType: 'Side Story' },
      { animeId: 1, relatedAnimeId: 3, relationType: 'Sequel' },
    ])
  })

  test('rol canónico se conserva; MAIN y vacío se normalizan', () => {
    const result = processAnimeCharacters(
      {
        data: [
          { character: { mal_id: 1 }, role: 'Main' },
          { character: { mal_id: 2 }, role: 'SUPPORTING' },
          { character: { mal_id: 3 }, role: '' },
        ],
      } as never,
      task(1)
    )
    expect(result.animeCharacters.map((c) => c.role)).toEqual([
      'Main',
      'Supporting',
      'Supporting',
    ])
  })
})

describe('MAL HTML: relaciones', () => {
  const html = `<div class="related-entries">
    <div class="entry"><div class="relation">Side story (TV)</div><div class="title"><a href="/anime/7/x">X</a></div></div>
    <div class="entry"><div class="relation">Prequel</div><div class="title"><a href="/anime/5/self">Self</a></div></div>
    <div class="entry"><div class="relation">Sequel</div><div class="title"><a href="/anime/9/y">Y</a></div></div>
  </div>`

  test('tipo en estilo MAL y sin auto-relación', () => {
    const result = processMalCharacters({ html, animeId: 5 }, task(5))
    expect(result.animeRelations).toEqual([
      { animeId: 5, relationType: 'Side Story', relatedAnimeId: 7 },
      { animeId: 5, relationType: 'Sequel', relatedAnimeId: 9 },
    ])
  })
})

describe('MAL manga: estado y relaciones', () => {
  const sheet = (status: string | undefined, related: unknown[]) =>
    processMalManga(
      {
        mangaId: 10,
        node: { id: 10, title: 'M', status, related_manga: related },
      } as never,
      task(10)
    )

  test('estado ya canónico se conserva', () => {
    expect(sheet('finished', []).manga.status).toBe('finished')
    expect(sheet('currently_publishing', []).manga.status).toBe(
      'currently_publishing'
    )
    expect(sheet(undefined, []).manga.status).toBeNull()
  })

  test('relaciones: estilo MAL y sin auto-relación', () => {
    const { relations } = sheet('finished', [
      { node: { id: 11 }, relation_type: 'side_story' },
      { node: { id: 10 }, relation_type: 'sequel' },
      { node: { id: 12 } },
    ])
    expect(relations).toEqual([
      { mangaId: 10, relatedMangaId: 11, relationType: 'Side Story' },
      { mangaId: 10, relatedMangaId: 12, relationType: 'Other' },
    ])
  })
})

describe('AnimeThemes: music.type', () => {
  const raw = (types: string[]) =>
    ({
      pageProps: {
        anime: {
          resources: [
            { site: 'MyAnimeList', link: 'https://myanimelist.net/anime/20' },
          ],
          themes: types.map((type, i) => ({
            type,
            id: 100 + i,
            song: { title: `T${i}`, performances: [] },
            entries: [],
          })),
        },
      },
    }) as never

  test('OP/ED se conservan y otros tipos no entran', () => {
    const result = processAnimeThemes(raw(['OP', 'ED', 'IN']), task(20))
    expect(result.musics.map((m) => m.type)).toEqual(['OP', 'ED'])
    expect(result.animeMusics.map((a) => a.musicId)).toEqual([100, 101])
  })

  test('opening/ending se normalizan a OP/ED', () => {
    const result = processAnimeThemes(raw(['opening', 'Ending']), task(20))
    expect(result.musics.map((m) => m.type)).toEqual(['OP', 'ED'])
  })
})
