import { describe, expect, test } from 'bun:test'
import { processAnimeEpisodes } from '../src/processors/animeEpisodes.js'
import {
  dropExtraEpisodes,
  foreignListReason,
  hasConfirmedEnd,
  kitsuListRejectionReason,
  parentSeasonListReason,
} from '../src/processors/kitsuEpisodeGuards.js'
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

const today = new Date('2026-12-27T15:00:00Z')
const airing = (status: string, episodes: number | null, airedTo?: string) => ({
  status,
  episodes,
  airedFrom: null,
  airedTo: airedTo ? new Date(airedTo) : null,
})
/** Semanales desde `start`, con los números `from..to`. */
const weekly = (from: number, to: number, start: string, title = '') =>
  Array.from({ length: to - from + 1 }, (_, i) => {
    const date = new Date(Date.parse(start) + i * 7 * 86_400_000)
    return ep(from + i, title, date.toISOString().slice(0, 10))
  })
const range1 = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe('hasConfirmedEnd', () => {
  test('finished, or airing with an end today or later', () => {
    expect(
      hasConfirmedEnd(airing('Finished Airing', 12, '2026-12-21'), today)
    ).toBe(true)
    expect(
      hasConfirmedEnd(airing('Currently Airing', 10, '2026-12-28'), today)
    ).toBe(true)
    expect(
      hasConfirmedEnd(airing('Currently Airing', 10, '2026-12-27'), today)
    ).toBe(true)
  })

  test('a past end on an airing title is stale (Rayearth 59204)', () => {
    expect(
      hasConfirmedEnd(airing('Currently Airing', 12, '2026-12-09'), today)
    ).toBe(false)
  })

  test('an airing end stays trusted for 14 days (Psyren 63098)', () => {
    const psyren = airing('Currently Airing', 10, '2026-12-28')
    const at = (date: string) =>
      hasConfirmedEnd(psyren, new Date(`${date}T15:00:00Z`))
    expect(at('2027-01-05')).toBe(true)
    expect(at('2027-01-11')).toBe(true)
    expect(at('2027-01-12')).toBe(false)
  })

  test('without an end date or without the anime there is none', () => {
    expect(hasConfirmedEnd(airing('Finished Airing', 12), today)).toBe(false)
    expect(hasConfirmedEnd(undefined, today)).toBe(false)
  })
})

describe('dropExtraEpisodes with a confirmed end', () => {
  test('drops dated and undated placeholders (Psyren 63098)', () => {
    const result = list([
      ...weekly(1, 9, '2026-10-26', 'Dolkey'),
      ep(10, '', '2026-12-28'),
      ep(11, '', '2027-01-04'),
      ep(12, '', '2026-12-21'),
      ep(13, '', '2026-12-28'),
      ...range1(14, 52).map((n) => ep(n)),
    ])
    expect(numbers(dropExtraEpisodes(result, 10, true))).toEqual(range1(1, 10))
  })

  test('drops dated default titles (Romelia Senki 59787)', () => {
    const result = list([
      ...weekly(1, 12, '2026-10-05', 'The Saints Vow'),
      ...weekly(13, 16, '2026-12-28').map((e) => ({
        ...e,
        title: `Episode ${e.number}`,
      })),
      ...range1(17, 24).map((n) => ep(n)),
    ])
    expect(numbers(dropExtraEpisodes(result, 12, true))).toEqual(range1(1, 12))
  })

  test('accepts a default title with another number (Pokemon 53876)', () => {
    const result = list([
      ep(162, 'Navi is a Rising Volteccer!', '2026-12-18'),
      ep(163, 'Episode 16', '2026-12-25'),
    ])
    expect(numbers(dropExtraEpisodes(result, 162, true))).toEqual([162])
    expect(numbers(dropExtraEpisodes(result, 162))).toEqual([162, 163])
  })

  test('drops a repeated list and its media (Last Boss 63140)', () => {
    const first = weekly(1, 10, '2026-10-03', 'Lufas')
    const result = list(
      [
        ...first,
        ...weekly(11, 12, '2026-12-12', 'Lufas'),
        ...first.map((e) => ({ ...e, number: e.number + 12 })),
      ],
      [1, 13, 22]
    )
    const out = dropExtraEpisodes(result, 12, true)
    expect(numbers(out)).toEqual(range1(1, 12))
    expect(out.episodeMedia?.map((m) => m.number)).toEqual([1])
  })

  test('keeps a repeated date without a confirmed end', () => {
    const result = list([
      ...weekly(1, 2, '2026-10-03', 'A'),
      ep(3, 'B', '2026-10-03'),
    ])
    expect(dropExtraEpisodes(result, 2)).toEqual(result)
  })

  test('one dated episode up to the total is not a list (Free! 35198)', () => {
    const result = list([
      ep(1, 'Complete Movie', '2017-10-28'),
      ep(2, 'Part 1 of 4', '2017-10-28'),
      ep(3, 'Part 2 of 4', '2017-10-28'),
      ep(4, 'Part 3 of 4', '2017-10-28'),
    ])
    expect(dropExtraEpisodes(result, 1, true)).toEqual(result)
  })

  test('same-day releases are not a repeated list (Hetalia Fan Disc)', () => {
    const result = list([
      ep(1, 'A', '2011-01-01'),
      ep(2, 'B', '2011-01-01'),
      ep(3, 'C', '2011-01-01'),
    ])
    expect(dropExtraEpisodes(result, 2, true)).toEqual(result)
  })

  test('keeps real-titled extras with their own dates (To LOVE-Ru)', () => {
    const result = list([
      ...weekly(1, 12, '2015-07-07', 'Darkness'),
      ep(13, 'Extra A', '2015-10-29'),
      ep(14, 'Extra B', '2015-10-29'),
    ])
    expect(dropExtraEpisodes(result, 12, true)).toEqual(result)
  })

  test('without a confirmed end dated extras keep everything (Beerus)', () => {
    const result = list([...weekly(1, 19, '2026-08-01'), ep(20)])
    expect(dropExtraEpisodes(result, 12, false)).toEqual(result)
  })

  test('without a total nothing is dropped', () => {
    const result = list([ep(1, 'A', '2026-10-03'), ep(2)])
    expect(dropExtraEpisodes(result, null, true)).toEqual(result)
  })
})

describe('foreignListReason', () => {
  test('rejects past episodes of a not yet aired title (54440)', () => {
    const episodes = [...weekly(1, 6, '2025-04-16', 'Miles Away'), ep(7)]
    expect(foreignListReason(episodes, 'Not yet aired', today)).toContain(
      'kitsu:foreign_list'
    )
  })

  test('keeps undated, recent and future lists', () => {
    const keep = (episodes: ReturnType<typeof dated>) =>
      expect(
        foreignListReason(episodes, 'Not yet aired', today)
      ).toBeUndefined()
    keep(dated(undefined, undefined))
    keep(dated('2027-01-05', '2027-01-12'))
    keep(dated('2026-11-26'))
  })

  test('an episode dated today or later keeps the list (Historie 63215)', () => {
    const episodes = dated(
      '2027-01-09',
      '2027-01-09',
      '2026-01-16',
      '2026-01-23',
      '2026-01-30',
      undefined
    )
    expect(foreignListReason(episodes, 'Not yet aired', today)).toBeUndefined()
    expect(
      foreignListReason(
        dated('2025-04-16', '2026-12-27'),
        'Not yet aired',
        today
      )
    ).toBeUndefined()
  })

  test('only applies to not yet aired titles', () => {
    expect(
      foreignListReason(dated('2025-04-16'), 'Currently Airing', today)
    ).toBeUndefined()
    expect(
      foreignListReason(dated('2025-04-16'), undefined, today)
    ).toBeUndefined()
  })
})

describe('kitsuListRejectionReason', () => {
  const historie = {
    status: 'Not yet aired',
    episodes: 12,
    airedFrom: new Date('2027-01-09'),
    airedTo: null,
  }
  const typo = ['2026-01-16', '2026-01-23', '2026-01-30']

  test('keeps an upcoming list with mistyped years (Historie 63215)', () => {
    const episodes = dated('2027-01-09', '2027-01-09', ...typo, undefined)
    expect(kitsuListRejectionReason(episodes, historie, today)).toBeUndefined()
  })

  test('without an upcoming episode the list is still rejected', () => {
    expect(kitsuListRejectionReason(dated(...typo), historie, today)).toContain(
      'kitsu:foreign_list'
    )
  })

  test('other titles keep the parent season check', () => {
    expect(
      kitsuListRejectionReason(
        dated('2027-01-09', ...typo),
        { ...historie, status: 'Currently Airing' },
        today
      )
    ).toContain('kitsu:parent_season_list')
  })
})
