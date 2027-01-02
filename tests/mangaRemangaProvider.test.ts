import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { RemangaProvider } from '../src/libs/manga-providers/remanga-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })

describe('RemangaProvider', () => {
  test('serves ru images, picks largest branch, skips paid chapters and flattens pages', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/api/v2/search/?',
        reply: () =>
          jsonResponse({
            results: [
              {
                id: 95665,
                dir: 'chainsaw-man',
                main_name: 'Человек-бензопила',
                secondary_name: 'Chainsaw Man',
                issue_year: 2018,
              },
            ],
          }),
      },
      {
        match: '/api/v2/titles/chainsaw-man/',
        reply: () =>
          jsonResponse({
            branches: [
              { id: 10, count_chapters: 5 },
              { id: 75182, count_chapters: 100 },
            ],
          }),
      },
      {
        match: '/api/v2/titles/chapters/?',
        reply: () =>
          jsonResponse({
            results: [
              { id: 904840, chapter: '1', name: 'Пёс', is_paid: false },
              { id: 904841, chapter: '2', name: 'Paid', is_paid: true },
            ],
          }),
      },
      {
        match: '/api/v2/titles/chapters/904840/',
        reply: () =>
          jsonResponse({
            pages: [
              [{ link: 'https://img3.reimg2.org/1.webp' }],
              [{ link: 'https://img3.reimg2.org/2.webp' }],
            ],
          }),
      },
    ])
    const provider = new RemangaProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.contentFormat).toBe('images')
    expect(provider.languages).toEqual(['ru'])

    const hit = await provider.search({
      malId: 116778,
      year: 2018,
      titles: ['Chainsaw Man'],
    })
    expect(hit).toEqual({
      ref: 'chainsaw-man',
      title: 'Chainsaw Man',
      year: 2018,
    })

    const chapters = await provider.listChapters(hit!, ['ru'])
    expect(chapters).toEqual([
      { language: 'ru', number: '1', ref: '904840', title: 'Пёс' },
    ])

    const pages = await provider.getPages('904840')
    expect(pages).toEqual({
      pages: [
        { url: 'https://img3.reimg2.org/1.webp' },
        { url: 'https://img3.reimg2.org/2.webp' },
      ],
      headers: { Referer: 'https://remanga.org/' },
    })
  })

  test('rejects invalid refs and degrades cleanly on error or kill switch', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new RemangaProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('abc')).toBeUndefined()
    expect(
      await provider.listChapters({ ref: 'x', title: 'X' }, ['en'])
    ).toEqual([])
    expect(await provider.search({ malId: 1, titles: ['X'] })).toBeUndefined()
    expect(
      new RemangaProvider({ enabled: false, store: createMemoryStore() })
        .languages
    ).toEqual([])
  })
})
