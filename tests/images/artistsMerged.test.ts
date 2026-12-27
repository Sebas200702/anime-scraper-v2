import { describe, expect, test } from 'bun:test'
import type { AtArtist } from '../../src/libs/images/artists/animethemes.js'
import { planStaffLinks } from '../../src/libs/images/artists/link.js'
import {
  matchArtists,
  sharedGroups,
} from '../../src/libs/images/artists/match.js'

const at: AtArtist = {
  id: 7,
  slug: 'aya-hirano',
  names: ['Aya Hirano'],
  animeIds: [1],
  titles: [],
  malPeople: [],
  anilist: [],
  anidb: [],
  ann: [],
}
const row = (id: number, merged = false, malId: number | null = null) => ({
  id,
  name: 'Aya Hirano',
  malId,
  animeIds: [1],
  titles: [],
  merged,
})
const staff = [
  {
    malId: 100,
    names: ['Aya Hirano'],
    anilistId: null,
    animeIds: [1],
    hasImage: true,
  },
]
const plan = (artists: ReturnType<typeof row>[]) =>
  planStaffLinks(artists, staff, matchArtists(artists, [at]), [at])

describe('merged artists', () => {
  test('a merged row gets no match, so no ids or image', () => {
    const matches = matchArtists([row(1), row(2, true)], [at])
    expect([...matches.keys()]).toEqual([1])
    expect(sharedGroups(matches).size).toBe(0)
  })
  test('only the kept row is a candidate, so the link resolves', () => {
    expect(plan([row(1), row(2), row(3)]).links).toEqual([])
    const out = plan([row(1), row(2, true), row(3, true)])
    expect(out.links).toEqual([{ artistId: 1, malId: 100 }])
    expect(out.skipped).toEqual([])
  })
  test('a mal_id held by a merged row still counts as taken', () => {
    const out = plan([row(1), row(2, true, 100)])
    expect(out.links).toEqual([])
    expect(out.skipped).toEqual([
      { artistId: 1, malId: 100, reason: 'mal-held' },
    ])
  })
})
