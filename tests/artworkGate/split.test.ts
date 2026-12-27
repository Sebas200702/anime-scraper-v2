import { describe, expect, test } from 'bun:test'
import { splitByOwner } from '../../src/libs/artworkGate/split.js'
import { anime, gateOf, owner } from './fixtures.js'

describe('splitByOwner', () => {
  test('groups one id by kind and drops foreign anime', async () => {
    const gate = gateOf(
      [
        { anime: anime(1, 'Monster'), related: [] },
        { anime: anime(2, 'Akira', { type: 'Movie' }), related: [] },
        { anime: anime(3, 'Gintama'), related: [] },
      ],
      [owner('tvdb-series-4', 'Monster'), owner('tvdb-movie-4', 'Akira')]
    )
    const { groups, rejected } = await splitByOwner(
      {
        tvdbId: 4,
        type: null,
        missing: { 1: ['background'], 2: ['clearlogo'], 3: ['clearart'] },
      },
      gate
    )
    expect(groups).toEqual([
      { tvdbId: 4, type: null, missing: { 1: ['background'] } },
      { tvdbId: 4, type: 'Movie', missing: { 2: ['clearlogo'] } },
    ])
    expect(rejected).toBe(1)
  })

  test('narrows the types of a movie that borrows from a series', async () => {
    const show = anime(4, 'Akira')
    const gate = gateOf(
      [
        {
          anime: anime(2, 'Akira Movie', { type: 'Movie' }),
          related: [show],
        },
      ],
      [owner('tvdb-series-4', 'Akira')]
    )
    const series = {
      tvdbId: 4,
      type: 'Movie',
      missing: { 2: ['poster', 'clearlogo'] },
      lacking: { 2: ['poster', 'clearlogo'] },
    }
    const gaps = await splitByOwner(series, gate)
    expect(gaps.groups).toEqual([
      { tvdbId: 4, type: null, missing: { 2: ['clearlogo'] } },
    ])
    expect((await splitByOwner(series, gate, true)).groups).toEqual([])
  })
})
