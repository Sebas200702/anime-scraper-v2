import { describe, expect, test } from 'bun:test'
import { applyJudged } from '../../src/libs/images/foreignArtwork/judged.js'
import { urlOwnerUnproven } from '../../src/libs/images/foreignArtwork/proof.js'

const tvdb = 'https://artworks.thetvdb.com/banners'
const row = (id: number, src: string) => ({ id, source: 'tvdb', src })

describe('a TVDB id in a URL', () => {
  const rows = [row(1, `${tvdb}/series/372206/posters/a.jpg`)]

  test('proves nothing once the record lists none of the images', () => {
    expect(urlOwnerUnproven('foreign', 'tvdb', [], rows)).toBe(true)
    expect(urlOwnerUnproven('foreign', 'tvdb', ['x.jpg'], rows)).toBe(true)
  })

  test('holds while the record lists one of them', () => {
    expect(
      urlOwnerUnproven('foreign', 'tvdb', ['series/372206/posters/a.jpg'], rows)
    ).toBe(false)
  })

  test('only matters for a foreign TVDB owner with rows', () => {
    expect(urlOwnerUnproven('match', 'tvdb', [], rows)).toBe(false)
    expect(urlOwnerUnproven('foreign', 'tmdb', [], rows)).toBe(false)
    expect(urlOwnerUnproven('foreign', 'tvdb', [], [])).toBe(false)
  })
})

describe('verdicts decided by eye', () => {
  const findings = () => [
    { malId: 1, key: 'tmdb-tv-2', verdict: 'review', evidence: 'x' },
    { malId: 3, key: 'tmdb-tv-4', verdict: 'match', evidence: 'y' },
  ]
  const judged = [
    { malId: 1, key: 'tmdb-tv-2', verdict: 'foreign', evidence: 'cast photo' },
    { malId: 3, key: 'tmdb-tv-4', verdict: 'foreign', evidence: 'no' },
  ] as const

  test('settle only what the rules left in review', () => {
    const list = findings()
    applyJudged(list as never, judged)
    expect(list.map((f) => f.verdict)).toEqual(['foreign', 'match'])
    expect(list[0]?.evidence).toBe('judged by eye: cast photo')
  })
})
