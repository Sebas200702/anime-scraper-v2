import { describe, expect, test } from 'bun:test'
import {
  buildAnilistTitlesQuery,
  parseAnilistArgs,
  parseStreamingEpisodes,
} from '../src/scripts/fillEpisodeTitlesAnilist.js'

describe('parseStreamingEpisodes', () => {
  test('strips "Episode N - " and returns number + title', () => {
    expect(
      parseStreamingEpisodes([
        { title: 'Episode 1 - Asteroid Blues' },
        { title: 'Episode 12 - Jupiter Jazz - Part 2' },
        { title: 'Episode 3 – En dash title' },
      ])
    ).toEqual([
      { number: 1, title: 'Asteroid Blues' },
      { number: 12, title: 'Jupiter Jazz - Part 2' },
      { number: 3, title: 'En dash title' },
    ])
  })

  test('ignores entries without a number prefix, empty titles and null input', () => {
    expect(
      parseStreamingEpisodes([
        { title: 'Special' },
        { title: 'Episode 5 - ' },
        { title: 'Episode 6' },
        { title: null },
      ])
    ).toEqual([])
    expect(parseStreamingEpisodes(null)).toEqual([])
  })

  test('first entry wins on a duplicated number', () => {
    expect(
      parseStreamingEpisodes([
        { title: 'Episode 1 - A' },
        { title: 'Episode 1 - B' },
      ])
    ).toEqual([{ number: 1, title: 'A' }])
  })
})

describe('query and args', () => {
  test('batched Page query on idMal_in, 50 per page', () => {
    const q = buildAnilistTitlesQuery()
    expect(q).toContain('idMal_in: $ids')
    expect(q).toContain('perPage: 50')
    expect(q).toContain('streamingEpisodes { title }')
  })

  test('args: --mal-id, --limit, --dry', () => {
    expect(parseAnilistArgs(['--mal-id', '1', '--limit=20', '--dry'])).toEqual({
      malId: 1,
      limit: 20,
      dry: true,
    })
    expect(parseAnilistArgs([])).toEqual({
      malId: undefined,
      limit: undefined,
      dry: false,
    })
    expect(() => parseAnilistArgs(['--limit', 'x'])).toThrow('--limit')
  })
})
