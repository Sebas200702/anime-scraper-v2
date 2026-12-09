import { describe, expect, test } from 'bun:test'
import { MUSIC_CONFLICT_TARGETS } from '../src/libs/missingTasks/targets-music.js'
import { processAnimeBanners } from '../src/processors/anilist.js'
import { decideAnilistLink } from '../src/repositories/anilistIdLink.js'
import type { ScrapingTask } from '../src/types/index.js'

const task = (animeId: number) =>
  ({ payload: { animeId } }) as unknown as ScrapingTask
const media = (id: number, idMal: number | null) => ({
  id,
  idMal,
  bannerImage: null,
})

describe('decideAnilistLink', () => {
  test('writes the AniList id when AniList maps back to this MAL id', () => {
    expect(decideAnilistLink(5, media(900, 5))).toEqual({
      animeId: 5,
      anilistId: 900,
    })
  })

  test('null when AniList returns none', () => {
    expect(decideAnilistLink(5, null)).toEqual({ animeId: 5, anilistId: null })
  })

  test('null when AniList maps the media to a different MAL id', () => {
    expect(decideAnilistLink(5, media(900, 6))).toEqual({
      animeId: 5,
      anilistId: null,
    })
    expect(decideAnilistLink(5, media(900, null))).toEqual({
      animeId: 5,
      anilistId: null,
    })
  })
})

describe('processAnimeBanners anilistLink', () => {
  test('exposes the resolved link next to the banner data', () => {
    const result = processAnimeBanners(
      { data: { Media: media(900, 5) } } as never,
      task(5)
    )
    expect(result.anilistLink).toEqual({ animeId: 5, anilistId: 900 })
  })

  test('no media (data.Media null) clears the link', () => {
    const result = processAnimeBanners(
      { data: { Media: null } } as never,
      task(5)
    )
    expect(result.anilistLink).toEqual({ animeId: 5, anilistId: null })
  })
})

describe('anilist-id-conflicts target', () => {
  const target = MUSIC_CONFLICT_TARGETS['anilist-id-conflicts']
  test('reuses the anime_banner_hydration identity', () => {
    expect(target?.source).toBe('anilist')
    expect(target?.taskType).toBe('anime_banner_hydration')
    expect(target?.priority).toBe(15)
    expect(target?.entityId(42)).toBe('anime_banner_42')
    expect(target?.payload(42)).toEqual({ animeId: 42 })
  })

  test('predicate is the audit anilist_id duplicate group', () => {
    expect(target?.whereSql).toContain('anilist_id IS NOT NULL')
    expect(target?.whereSql).toContain('HAVING count(*) > 1')
  })
})
