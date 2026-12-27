import { describe, expect, test } from 'bun:test'
import {
  appleCountry,
  lookupTracks,
  parseLookup,
} from '../src/libs/music/apple/lookup.js'
import { track } from './appleFixtures.js'

/** Hand-written lookup answers; no network. */
const getter = (byCountry: Record<string, number[]>) => {
  const urls: URL[] = []
  const get = async (url: string) => {
    const parsed = new URL(url)
    urls.push(parsed)
    const known = byCountry[parsed.searchParams.get('country') ?? ''] ?? []
    const ids = parsed.searchParams.get('id')?.split(',').map(Number) ?? []
    return { results: ids.filter((id) => known.includes(id)).map(track) }
  }
  return { get, urls }
}
const countries = (urls: URL[]) =>
  urls.map((u) => u.searchParams.get('country'))

describe('apple lookup', () => {
  test('reads the country of the link', () => {
    expect(appleCountry('https://music.apple.com/jp/album/x/1?i=2')).toBe('jp')
    expect(appleCountry('https://music.apple.com/US/album/x/1?i=2')).toBe('us')
    expect(appleCountry('https://music.apple.com/album/x/1?i=2')).toBeNull()
    expect(appleCountry(null)).toBeNull()
  })

  test("asks the link's store only, one request per country", async () => {
    const { get, urls } = getter({ jp: [1, 2], us: [3] })
    const found = await lookupTracks(
      [
        { appleId: '1', country: 'jp' },
        { appleId: '2', country: 'jp' },
        { appleId: '3', country: 'us' },
        { appleId: '4', country: 'jp' },
      ],
      get
    )
    expect(countries(urls)).toEqual(['jp', 'us'])
    expect(urls[0]?.searchParams.get('id')).toBe('1,2,4')
    expect([...found.keys()]).toEqual(['1', '2', '3'])
  })

  test('without a country: jp, then us once for what jp lacks', async () => {
    const { get, urls } = getter({ jp: [1], us: [2] })
    const found = await lookupTracks(
      ['1', '2', '3'].map((appleId) => ({ appleId, country: null })),
      get
    )
    expect(countries(urls)).toEqual(['jp', 'us'])
    expect(urls[1]?.searchParams.get('id')).toBe('2,3')
    expect([...found.keys()].sort()).toEqual(['1', '2'])
  })

  test('splits large sets into batches', async () => {
    const { get, urls } = getter({})
    const requests = Array.from({ length: 230 }, (_, i) => ({
      appleId: String(i + 1),
      country: 'jp',
    }))
    await lookupTracks(requests, get)
    expect(
      urls.map((u) => u.searchParams.get('id')?.split(',').length)
    ).toEqual([100, 100, 30])
  })

  test('accepts only requested track ids', () => {
    const found = parseLookup(
      { results: [{ wrapperType: 'collection', collectionId: 1 }, track(9)] },
      ['1']
    )
    expect(found.size).toBe(0)
  })

  test('an unreadable answer is a failure, not a miss', () => {
    expect(() => parseLookup({}, ['1'])).toThrow()
  })
})
