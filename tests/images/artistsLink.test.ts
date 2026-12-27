import { describe, expect, test } from 'bun:test'
import type { AtArtist } from '../../src/libs/images/artists/animethemes.js'
import { planStaffLinks } from '../../src/libs/images/artists/link.js'
import type { Match } from '../../src/libs/images/artists/match.js'

const staff = (over: object = {}) => ({
  malId: 100,
  names: ['Matsumoto, Rica'],
  anilistId: null as number | null,
  animeIds: [10],
  hasImage: true,
  ...over,
})
const artist = (over: object = {}) => ({
  id: 1,
  name: 'Rica Matsumoto',
  malId: null as number | null,
  animeIds: [10],
  titles: [],
  ...over,
})
const none = new Map<number, Match>()
const plan = (
  artists: ReturnType<typeof artist>[],
  people: ReturnType<typeof staff>[],
  matches = none,
  at: AtArtist[] = []
) => planStaffLinks(artists, people, matches, at)

describe('planStaffLinks', () => {
  test('links an exact name with a shared anime', () => {
    expect(plan([artist()], [staff()]).links).toEqual([
      { artistId: 1, malId: 100 },
    ])
  })
  test('needs a shared anime', () => {
    expect(plan([artist({ animeIds: [2] })], [staff()]).links).toEqual([])
  })
  test('skips two staff candidates', () => {
    const out = plan([artist()], [staff(), staff({ malId: 101 })])
    expect(out.links).toEqual([])
    expect(out.skipped[0]?.reason).toBe('several-staff')
  })
  test('skips a staff matched by several artist rows', () => {
    const out = plan(
      [artist(), artist({ id: 2, name: 'Matsumoto Rica' })],
      [staff()]
    )
    expect(out.links).toEqual([])
    expect(out.skipped.map((s) => s.reason)).toEqual([
      'several-artists',
      'several-artists',
    ])
  })
  test('skips a MAL id another row holds', () => {
    const out = plan(
      [artist(), artist({ id: 2, name: 'Alias', malId: 100 })],
      [staff()]
    )
    expect(out.skipped[0]?.reason).toBe('mal-held')
  })
  test('skips every row of a shared AnimeThemes artist', () => {
    const matches = new Map<number, Match>([
      [1, { status: 'proven', at: 7, via: 'name+work' }],
      [2, { status: 'proven', at: 7, via: 'name+work' }],
    ])
    const out = plan(
      [artist(), artist({ id: 2, name: 'R. M.' })],
      [staff()],
      matches
    )
    expect(out.links).toEqual([])
    expect(out.skipped[0]?.reason).toBe('at-group')
  })
  test('sends a one-word name to review without a second proof', () => {
    const out = plan([artist({ name: 'Aya' })], [staff({ names: ['Aya'] })])
    expect(out.links).toEqual([])
    expect(out.review).toEqual([{ artistId: 1, malId: 100, name: 'Aya' }])
  })
  test('writes a one-word name with two shared anime', () => {
    const out = plan(
      [artist({ name: 'Aya', animeIds: [10, 11] })],
      [staff({ names: ['Aya'], animeIds: [10, 11] })]
    )
    expect(out.links.length).toBe(1)
  })
  test('never links composite or character rows', () => {
    const out = plan([artist({ name: 'Rica Matsumoto (CV: X)' })], [staff()])
    expect(out.links).toEqual([])
  })
})
