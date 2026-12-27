import { describe, expect, test } from 'bun:test'
import { SkippedTaskError } from '../../src/libs/skippedTaskError.js'
import { anime, gateOf, owner } from './fixtures.js'

const yourName = {
  anime: anime(32281, 'Kimi no Na wa.', {
    titleEnglish: 'Your Name.',
    type: 'Movie',
  }),
  related: [],
}

describe('artwork identity gate', () => {
  test('rejects a foreign owner as a skipped task and logs it', async () => {
    const calls = { lookups: [], loads: [], logs: [] as string[] }
    const gate = gateOf(
      [yourName],
      [owner('tvdb-movie-341', 'Call Me by Your Name', { year: 2017 })],
      calls
    )
    const error = await gate.require(32281, 'tvdb', 341).catch((e) => e)
    expect(error).toBeInstanceOf(SkippedTaskError)
    expect(error.reason).toStartWith('identity:tvdb:movie:341')
    expect(calls.logs.join()).toContain('32281')
    expect(calls.logs.join()).toContain('Call Me by Your Name')
  })

  test('looks a movie up as a movie first and stops there', async () => {
    const calls = { lookups: [] as string[], loads: [], logs: [] }
    const gate = gateOf([yourName], [owner('tmdb-movie-5', 'Your Name')], calls)
    expect(await gate.require(32281, 'tmdb', 5)).toBe('movie')
    expect(calls.lookups).toEqual(['tmdb-movie-5'])
  })

  test('uses the other kind only when identity confirms it', async () => {
    const ova = { anime: anime(1, 'Mononoke', { type: 'OVA' }), related: [] }
    const confirmed = gateOf([ova], [owner('tvdb-movie-9', 'Mononoke')])
    expect(await confirmed.require(1, 'tvdb', 9)).toBe('movie')
    const foreign = gateOf([ova], [owner('tvdb-movie-9', 'Heat')])
    expect(await foreign.resolve(1, 'tvdb', 9)).toMatchObject({ ok: false })
  })

  test('a season entry keeps the art of its franchise series', async () => {
    const season2 = {
      anime: anime(25777, 'Shingeki no Kyojin Season 2', { year: 2017 }),
      related: [
        anime(16498, 'Shingeki no Kyojin', {
          titleEnglish: 'Attack on Titan',
          year: 2013,
        }),
      ],
    }
    const gate = gateOf(
      [season2],
      [owner('tvdb-series-267440', 'Attack on Titan', { year: 2013 })]
    )
    expect(await gate.require(25777, 'tvdb', 267440)).toBe('series')
  })

  test('says whether the title is the anime or its franchise', async () => {
    const gate = gateOf([yourName], [owner('tmdb-movie-5', 'Your Name')])
    expect(await gate.resolve(32281, 'tmdb', 5)).toMatchObject({
      ok: true,
      verdict: 'match',
    })
  })

  test('empty genres still need a title match', async () => {
    const gate = gateOf(
      [yourName],
      [owner('tvdb-movie-7', 'Some Drama', { genres: [] })]
    )
    expect(await gate.resolve(32281, 'tvdb', 7)).toMatchObject({ ok: false })
  })

  test('a curated id does not make a record without genres animated', async () => {
    const curated = {
      anime: anime(2841, 'Kuro Ai', { type: 'OVA', refTvdbId: 80682 }),
      related: [],
    }
    const bare = { year: 2006, genres: [] }
    const gate = gateOf(
      [curated],
      [owner('tvdb-series-80682', 'The Dark Side of Modern Love', bare)]
    )
    expect(await gate.resolve(2841, 'tvdb', 80682)).toMatchObject({ ok: false })
    const animated = gateOf(
      [curated],
      [owner('tvdb-series-80682', 'Another Name', { genres: ['Animation'] })]
    )
    expect(await animated.resolve(2841, 'tvdb', 80682)).toMatchObject({
      ok: true,
      verdict: 'franchise',
    })
  })

  test('loads anime once per batch and each title once', async () => {
    const calls = { lookups: [] as string[], loads: [] as number[][], logs: [] }
    const gate = gateOf(
      [
        { anime: anime(1, 'Monster'), related: [] },
        { anime: anime(2, 'Monster'), related: [] },
      ],
      [owner('tvdb-series-3', 'Monster')],
      calls
    )
    await gate.prime([1, 2])
    await Promise.all([1, 2].map((id) => gate.require(id, 'tvdb', 3)))
    expect(calls.loads).toEqual([[1, 2]])
    expect(calls.lookups).toEqual(['tvdb-series-3'])
  })
})
