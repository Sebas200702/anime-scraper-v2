import { describe, expect, test } from 'bun:test'
import {
  dropExtraEpisodes,
  parentSeasonListReason,
  processAnimeEpisodes,
} from '../src/processors/animeEpisodes.js'
import type {
  EpisodeProcessorResult,
  ScrapingTask,
} from '../src/types/index.js'
import parentList from './fixtures/kitsu-episodes-guard/parent-season-list.json' with {
  type: 'json',
}

const range = {
  airedFrom: new Date('2020-10-05'),
  airedTo: new Date('2020-12-21'),
}
const dated = (...dates: (string | undefined)[]) =>
  dates.map((aired) => ({ aired }))

describe('parentSeasonListReason', () => {
  test('rejects a list whose dated episodes are mostly outside the range', () => {
    const result = processAnimeEpisodes(
      parentList as never,
      { payload: { anime_id: 1 } } as unknown as ScrapingTask
    )
    expect(parentSeasonListReason(result.episodes, range)).toContain(
      'kitsu:parent_season_list'
    )
  })

  test('accepts a list inside the aired range', () => {
    expect(
      parentSeasonListReason(
        dated('2020-10-05', '2020-10-12', '2020-12-21'),
        range
      )
    ).toBeUndefined()
  })

  test('the ±31 day margin is inclusive of nearby dates', () => {
    expect(
      parentSeasonListReason(dated('2020-09-10', '2021-01-15'), range)
    ).toBeUndefined()
    expect(
      parentSeasonListReason(dated('2020-08-01', '2021-03-01'), range)
    ).toBeDefined()
  })

  test('exactly half outside is accepted, majority outside rejected', () => {
    expect(
      parentSeasonListReason(dated('2020-10-05', '2018-01-01'), range)
    ).toBeUndefined()
    expect(
      parentSeasonListReason(
        dated('2020-10-05', '2018-01-01', '2018-01-08'),
        range
      )
    ).toBeDefined()
  })

  test('cannot judge without dates or without an aired range: accepts', () => {
    expect(
      parentSeasonListReason(dated(undefined, undefined), range)
    ).toBeUndefined()
    expect(
      parentSeasonListReason(dated('2018-01-01', '2018-01-08'), undefined)
    ).toBeUndefined()
    expect(
      parentSeasonListReason(dated('2018-01-01', '2018-01-08'), {
        airedFrom: null,
        airedTo: null,
      })
    ).toBeUndefined()
    expect(parentSeasonListReason(dated('2018-01-01'), range)).toBeUndefined()
  })

  test('airing anime (no aired_to) has no upper bound', () => {
    expect(
      parentSeasonListReason(dated('2025-01-01', '2026-06-01'), {
        airedFrom: new Date('2020-10-05'),
        airedTo: null,
      })
    ).toBeUndefined()
  })
})

const ep = (number: number, title = '', aired?: string) => ({
  animeId: 1,
  number,
  title,
  synopsis: '',
  duration: '24 min',
  aired,
})
const list = (
  episodes: ReturnType<typeof ep>[],
  thumbs: number[] = []
): EpisodeProcessorResult => ({
  episodes,
  episodeMedia: thumbs.map((number) => ({ animeId: 1, number, src: 'x.jpg' })),
})
const numbers = (r: EpisodeProcessorResult) => r.episodes.map((e) => e.number)

describe('dropExtraEpisodes', () => {
  test('drops placeholders above the announced total', () => {
    const result = list(
      [
        ep(1, 'Start', '2024-01-01'),
        ep(2),
        ep(3),
        ep(4, '  '),
        ep(5, 'Episode 5'),
        ep(6, 'EPISODE 006'),
      ],
      [1]
    )
    const out = dropExtraEpisodes(result, 2)
    expect(numbers(out)).toEqual([1, 2])
    expect(out.episodeMedia).toEqual(result.episodeMedia)
  })

  test('keeps an episode above the total with a real title', () => {
    expect(numbers(dropExtraEpisodes(list([ep(3, 'OVA')]), 2))).toEqual([3])
    expect(
      numbers(dropExtraEpisodes(list([ep(3, 'Episode 3: End')]), 2))
    ).toEqual([3])
  })

  test('keeps an episode above the total with a thumbnail', () => {
    expect(numbers(dropExtraEpisodes(list([ep(3), ep(4)], [3]), 2))).toEqual([
      3,
    ])
  })

  test('a dated episode above the total means the total is stale', () => {
    const result = list([ep(1), ep(3, '', '2024-01-15'), ep(4)])
    expect(dropExtraEpisodes(result, 2)).toEqual(result)
  })

  test('without a total nothing is dropped', () => {
    const result = list([ep(1), ep(2)])
    expect(dropExtraEpisodes(result, null)).toEqual(result)
    expect(dropExtraEpisodes(result, undefined)).toEqual(result)
    expect(dropExtraEpisodes(result, 0)).toEqual(result)
  })

  test('a normal list is returned unchanged', () => {
    const result = list([ep(1), ep(2, 'Episode 2')], [1])
    expect(dropExtraEpisodes(result, 2)).toEqual(result)
  })
})
