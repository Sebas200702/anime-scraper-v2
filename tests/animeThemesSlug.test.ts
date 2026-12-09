import { describe, expect, test } from 'bun:test'
import {
  matchSlugCandidates,
  resolveSlugsByMalId,
} from '../src/services/animeThemesSlug.js'

const list = [
  { slug: 'bocchi_the_rock', name: 'Bocchi the Rock!' },
  { slug: 'dup_a', name: 'Twin Show' },
  { slug: 'dup_b', name: 'Twin  Show' },
  { slug: 'other', name: 'Other' },
]
const page = (malId: number | null) => ({
  pageProps: {
    anime: {
      resources: malId
        ? [
            {
              site: 'MyAnimeList',
              link: `https://myanimelist.net/anime/${malId}`,
            },
          ]
        : [],
    },
  },
})
const gate = { acquire: async () => undefined }

describe('matchSlugCandidates', () => {
  test('matches by normalized title, any of the titles', () => {
    expect(matchSlugCandidates(['bocchi the rock', null], list)).toEqual([
      'bocchi_the_rock',
    ])
    expect(matchSlugCandidates(['Twin Show'], list)).toEqual(['dup_a', 'dup_b'])
    expect(matchSlugCandidates(['nope'], list)).toEqual([])
  })
})

describe('resolveSlugsByMalId', () => {
  const pages: Record<string, ReturnType<typeof page>> = {
    bocchi_the_rock: page(47917),
    dup_a: page(11),
    dup_b: page(22),
  }
  const run = (animes: { malId: number; titles: (string | null)[] }[]) =>
    resolveSlugsByMalId({
      animes,
      list,
      fetchPage: async (slug) => pages[slug] as never,
      gate,
    })

  test('keeps a candidate only when its page links back to the MAL id', async () => {
    const r = await run([
      { malId: 47917, titles: ['Bocchi the Rock!'] },
      { malId: 22, titles: ['Twin Show'] },
      { malId: 99, titles: ['Twin Show'] },
      { malId: 5, titles: ['Unknown'] },
    ])
    expect(r.slugs.get(47917)).toBe('bocchi_the_rock')
    expect(r.slugs.get(22)).toBe('dup_b')
    expect(r.slugs.has(99)).toBe(false)
    expect(r.unresolved).toEqual([99, 5])
  })

  test('a failing page fetch leaves the anime unresolved, never throws', async () => {
    const r = await resolveSlugsByMalId({
      animes: [{ malId: 47917, titles: ['Bocchi the Rock!'] }],
      list,
      fetchPage: async () => {
        throw new Error('boom')
      },
      gate,
    })
    expect(r.unresolved).toEqual([47917])
  })

  test('every page fetch goes through the rate gate', async () => {
    let acquired = 0
    await resolveSlugsByMalId({
      animes: [{ malId: 11, titles: ['Twin Show'] }],
      list,
      fetchPage: async (slug) => pages[slug] as never,
      gate: { acquire: async () => void acquired++ },
    })
    expect(acquired).toBe(2)
  })
})
