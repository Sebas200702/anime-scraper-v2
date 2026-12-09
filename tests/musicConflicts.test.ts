import { describe, expect, test } from 'bun:test'
import {
  ANIMETHEMES_CONFLICT_PREDICATE,
  MUSIC_CONFLICT_TARGETS,
  primeAnimeThemesSlugs,
} from '../src/libs/missingTasks/targets-music.js'
import {
  processAnimeThemes,
  resolveThemeSequences,
} from '../src/processors/animeThemes.js'
import type { ScrapingTask } from '../src/types/index.js'
import { animeThemesPayload, theme } from './fixtures/music-conflicts/themes.js'

const task = { entityId: 'sample_show' } as ScrapingTask

describe('resolveThemeSequences', () => {
  test('uses the AnimeThemes sequence per song', () => {
    const map = resolveThemeSequences([
      theme(1, 'OP', 1),
      theme(2, 'OP', 2),
      theme(3, 'ED', 1),
    ])
    expect(map.get(1)).toBe(1)
    expect(map.get(2)).toBe(2)
    expect(map.get(3)).toBe(1)
  })

  test('a lone unnumbered theme of a type is the first one', () => {
    expect(resolveThemeSequences([theme(1, 'OP', null)]).get(1)).toBe(1)
  })

  test('unnumbered themes stay NULL when 1 is taken or several are unnumbered', () => {
    const taken = resolveThemeSequences([
      theme(1, 'OP', 1),
      theme(2, 'OP', null),
    ])
    expect(taken.get(2)).toBeNull()
    const several = resolveThemeSequences([
      theme(1, 'ED', null),
      theme(2, 'ED', null),
    ])
    expect(several.get(1)).toBeNull()
    expect(several.get(2)).toBeNull()
  })

  test('never emits a duplicate number within a type', () => {
    const map = resolveThemeSequences([
      theme(1, 'OP', 2),
      theme(2, 'OP', 2),
      theme(3, 'OP', 3),
    ])
    expect(map.get(1)).toBeNull()
    expect(map.get(2)).toBeNull()
    expect(map.get(3)).toBe(3)
  })
})

describe('processAnimeThemes sequence + slug', () => {
  test('anime_music rows carry the resolved sequence; insert songs are dropped', () => {
    const result = processAnimeThemes(
      animeThemesPayload([
        theme(10, 'OP', 1),
        theme(11, 'OP', 2),
        theme(12, 'IN', null),
      ]) as never,
      task
    )
    expect(result.animeMusics).toEqual([
      { animeId: 777, musicId: 10, sequence: 1 },
      { animeId: 777, musicId: 11, sequence: 2 },
    ])
  })

  test('reports the slug so the anime can be re-targeted later', () => {
    const result = processAnimeThemes(
      animeThemesPayload([theme(10, 'OP', 1)]) as never,
      task
    )
    expect(result.animeThemesSlug).toEqual({
      animeId: 777,
      slug: 'sample_show',
    })
  })
})

describe('animethemes-music-conflicts target', () => {
  const target = MUSIC_CONFLICT_TARGETS['animethemes-music-conflicts']

  test('reuses the animeThemes initializer identity (slug, priority 10)', () => {
    primeAnimeThemesSlugs(new Map([[777, 'sample_show']]))
    expect(target?.source).toBe('animeThemes')
    expect(target?.taskType).toBe('anime_themes_hydration')
    expect(target?.priority).toBe(10)
    expect(target?.entityId(777)).toBe('sample_show')
    expect(target?.payload(777)).toEqual({ slug: 'sample_show' })
  })

  test('fails loudly for an anime without a known slug', () => {
    primeAnimeThemesSlugs(new Map())
    expect(() => target?.entityId(1)).toThrow(/slug/)
  })

  test('predicate reuses the audit rules (collisions + same-title)', () => {
    expect(ANIMETHEMES_CONFLICT_PREDICATE).toContain('am.sequence IS NOT NULL')
    expect(ANIMETHEMES_CONFLICT_PREDICATE).toContain(
      "count(DISTINCT nullif(trim(am.episodes), '')) = count(*)"
    )
    expect(ANIMETHEMES_CONFLICT_PREDICATE).toContain('count(DISTINCT m.id) > 1')
  })
})
