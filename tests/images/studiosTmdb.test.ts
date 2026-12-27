import { describe, expect, test } from 'bun:test'
import { createTmdb, pickLogo } from '../../src/libs/images/studios/tmdb.js'

const logo = (
  file_path: string,
  vote_average: number,
  extra: Record<string, unknown> = {}
) => ({
  file_path,
  file_type: '.png',
  vote_average,
  vote_count: 1,
  width: 100,
  ...extra,
})

describe('pickLogo', () => {
  test('best rated PNG or SVG, then votes, then width', () => {
    expect(
      pickLogo([
        logo('/a.png', 3),
        logo('/b.png', 5),
        logo('/c.jpg', 9, { file_type: '.jpg' }),
      ])
    ).toBe('https://image.tmdb.org/t/p/original/b.png')
    expect(
      pickLogo([
        logo('/a.png', 5),
        logo('/s.png', 5, { file_type: '.svg', vote_count: 3 }),
      ])
    ).toBe('https://image.tmdb.org/t/p/original/s.png')
    expect(pickLogo([])).toBeNull()
  })
})

const fake = (routes: Record<string, unknown>, status = 404) => {
  const seen: string[] = []
  const files = new Map<string, string>()
  return {
    seen,
    deps: {
      key: 'k',
      fetch: async (url: string) => {
        const path = new URL(url).pathname.replace('/3/', '')
        seen.push(path)
        return path in routes
          ? Response.json(routes[path])
          : new Response('', { status })
      },
      sleep: async () => {},
      read: async (name: string) => files.get(name) ?? null,
      write: async (name: string, text: string) => {
        files.set(name, text)
      },
    },
  }
}
const animated = {
  genres: [{ id: 16 }],
  production_companies: [{ id: 1, name: 'Bones' }],
}

describe('createTmdb', () => {
  test('tries the other kind when the first is not animation; caches', async () => {
    const http = fake({
      'tv/5': { genres: [{ id: 18 }], production_companies: [] },
      'movie/5': animated,
    })
    const tmdb = createTmdb(http.deps)
    expect(await tmdb.companies(5, false)).toEqual([{ id: 1, name: 'Bones' }])
    expect(await tmdb.companies(5, false)).toEqual([{ id: 1, name: 'Bones' }])
    expect(http.seen).toEqual(['tv/5', 'movie/5'])
  })
  test('a movie asks movie first; nothing found is empty', async () => {
    const http = fake({})
    expect(await createTmdb(http.deps).companies(8, true)).toEqual([])
    expect(http.seen).toEqual(['movie/8', 'tv/8'])
  })
  test('stops on 429 without the key in the message', async () => {
    const http = fake({}, 429)
    await expect(createTmdb(http.deps).companies(8, true)).rejects.toThrow(
      /^TMDB movie\/8: HTTP 429$/
    )
  })
})
