import { describe, expect, test } from 'bun:test'
import type { AtArtist } from '../../src/libs/images/artists/animethemes.js'
import {
  type ArtistDeps,
  parseArtistArgs,
  runArtists,
} from '../../src/libs/images/artists/run.js'

const at: AtArtist = {
  id: 7,
  slug: 'rica',
  names: ['Rica Matsumoto'],
  animeIds: [10],
  titles: [],
  malPeople: [],
  anilist: [],
  anidb: [],
  ann: [],
  image: 'https://a.example/large.avif',
}
const row = (id: number) => ({
  id,
  name: 'Rica Matsumoto',
  malId: null,
  animeIds: [10],
  titles: [],
})

const fake = () => {
  const calls: string[] = []
  const files = new Map<string, string>()
  const deps: ArtistDeps = {
    at: async () => [at],
    artists: async () => [row(1)],
    staff: async () => [
      {
        malId: 100,
        names: ['Matsumoto, Rica'],
        anilistId: null,
        animeIds: [10],
        hasImage: true,
      },
    ],
    externalIds: async () => new Map(),
    media: async () => new Set(),
    writeIds: async () => void calls.push('ids'),
    writeImages: async (rows) => (calls.push('images'), rows.length),
    writeLinks: async (links) => (calls.push('links'), links),
    save: async (name, text) => void files.set(name, text),
    log: () => {},
  }
  return { deps, calls, files }
}

describe('runArtists', () => {
  test('parses flags', () => {
    expect(parseArtistArgs(['--dry', '--limit', '5', '--step', 'ids'])).toEqual(
      { dry: true, limit: 5, refresh: false, steps: ['ids'] }
    )
    expect(() => parseArtistArgs(['--step', 'x'])).toThrow()
  })
  test('dry writes nothing to the database but reports', async () => {
    const { deps, calls, files } = fake()
    const out = await runArtists(parseArtistArgs(['--dry']), deps)
    expect(calls).toEqual([])
    expect(out).toMatchObject({ ids: 1, images: 1, links: 1 })
    expect([...files.keys()]).toEqual(['report.json'])
  })
  test('writes ids, images, links in order, each with undo', async () => {
    const { deps, calls, files } = fake()
    await runArtists(parseArtistArgs([]), deps)
    expect(calls).toEqual(['ids', 'images', 'links'])
    expect(files.get('undo-links.sql')).toContain('mal_id = 100')
    expect(files.has('undo-ids.sql')).toBe(true)
    expect(files.has('undo-images.sql')).toBe(true)
  })
  test('runs only the asked step', async () => {
    const { deps, calls } = fake()
    await runArtists(parseArtistArgs(['--step', 'images']), deps)
    expect(calls).toEqual(['images'])
  })
  test('counts rows left without a picture by the skips', async () => {
    const { deps, files } = fake()
    deps.at = async () => []
    deps.artists = async () => [row(1), row(2)]
    await runArtists(parseArtistArgs(['--dry']), deps)
    const report = JSON.parse(files.get('report.json')!)
    expect(report.skippedByReason).toEqual({ 'several-artists': 2 })
    expect(report.leftWithoutPicture).toBe(2)
  })
})
