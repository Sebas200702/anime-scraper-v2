import { describe, expect, test } from 'bun:test'
import { FmTeamProvider } from '../src/libs/manga-providers/fmteam-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })

const CATALOG_FIXTURE = {
  comics: [
    { slug: 'batuque', title: 'Batuque' },
    { slug: 'other', title: 'Other Series' },
  ],
}

const COMIC_FIXTURE = {
  comic: {
    title: 'Batuque',
    chapters: [
      {
        title: 'La vraie liberté',
        url: '/read/batuque/fr/ch/157',
        language: 'fr',
      },
      {
        title: 'Debut',
        url: '/read/batuque/fr/ch/1',
        language: 'fr',
      },
    ],
  },
}

const CHAPTER_FIXTURE = {
  chapter: {
    pages: [
      'https://fmteam.fr/storage/comics/batuque/01.png',
      'https://fmteam.fr/storage/comics/batuque/02.png',
    ],
  },
}

describe('FmTeamProvider', () => {
  test('caches the catalog in memory, lists chapters and returns pages with Referer', async () => {
    const { fetchImpl, calls } = createMockFetch([
      { match: '/api/comics/batuque', reply: () => jsonResponse(COMIC_FIXTURE) },
      { match: '/api/comics', reply: () => jsonResponse(CATALOG_FIXTURE) },
      { match: '/api/read/batuque/fr/ch/157', reply: () => jsonResponse(CHAPTER_FIXTURE) },
    ])
    const provider = new FmTeamProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.languages).toEqual(['fr'])
    const first = await provider.search({ malId: 1, titles: ['Batuque'] })
    const second = await provider.search({ malId: 1, titles: ['Batuque'] })
    expect(first).toEqual({ ref: 'batuque', title: 'Batuque' })
    expect(second).toEqual({ ref: 'batuque', title: 'Batuque' })
    expect(calls.filter((c) => c.url.endsWith('/api/comics'))).toHaveLength(1)

    const chapters = await provider.listChapters(
      { ref: 'batuque', title: 'Batuque' },
      ['fr']
    )
    expect(chapters).toEqual([
      {
        language: 'fr',
        number: '157',
        ref: '/read/batuque/fr/ch/157',
        title: 'La vraie liberté',
      },
      {
        language: 'fr',
        number: '1',
        ref: '/read/batuque/fr/ch/1',
        title: 'Debut',
      },
    ])

    const pages = await provider.getPages('/read/batuque/fr/ch/157')
    expect(pages).toEqual({
      pages: [
        { url: 'https://fmteam.fr/storage/comics/batuque/01.png' },
        { url: 'https://fmteam.fr/storage/comics/batuque/02.png' },
      ],
      headers: { Referer: 'https://fmteam.fr/' },
    })
  })

  test('rejects invalid refs and degrades cleanly on failure or kill switch', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new FmTeamProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('/invalid/path')).toBeUndefined()
    expect(
      await provider.listChapters({ ref: 'batuque', title: 'Batuque' }, ['en'])
    ).toEqual([])
    expect(
      await provider.search({ malId: 1, titles: ['Batuque'] })
    ).toBeUndefined()

    const disabled = new FmTeamProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
  })
})
