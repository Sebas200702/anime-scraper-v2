import { describe, expect, test } from 'bun:test'
import {
  parentSeasonListReason,
  processAnimeEpisodes,
} from '../src/processors/animeEpisodes.js'
import type { ScrapingTask } from '../src/types/index.js'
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
