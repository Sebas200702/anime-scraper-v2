import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { MangaWorldProvider } from '../src/libs/manga-providers/mangaworld-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
  <a class="card-cover" href="https://www.mangaworld.me/manga/4947/chainsaw-man" tabindex="-1" title="Chainsaw Man"></a>
  <a class="card-cover" href="https://www.mangaworld.me/manga/4948/chainsaw-man-colored" tabindex="-1" title="Chainsaw Man (Colored)"></a>
`

const SERIES_HTML = `
  <a class="btn" href="https://www.mangaworld.me/manga/4947/chainsaw-man/read/69c3e79d4d9bea5a8d0ed6b1">Ultimo capitolo</a>
  <a href="https://www.mangaworld.me/manga/4947/chainsaw-man/read/69c3e79d4d9bea5a8d0ed6b1"><span class="ch-label"><span class="ch-name">Capitolo 232</span></span></a>
  <a href="https://www.mangaworld.me/manga/4947/chainsaw-man/read/69b08ee3a8299150c7b9e93b"><span class="ch-label"><span class="ch-name">Capitolo 231</span></span></a>
`

const CHAPTER_HTML = `
  <img class="reader-page" src="https://cdn.mangaworld.me/chapters/csm/1.png" alt="Page 1" />
  <img class="reader-page" src="https://cdn.mangaworld.me/chapters/csm/2.png" alt="Page 2" />
`

describe('MangaWorldProvider', () => {
  test('serves it images, parses archive search, chapters and reader-page images', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/archive?', reply: () => new Response(SEARCH_HTML) },
      {
        match: '/read/69c3e79d4d9bea5a8d0ed6b1',
        reply: () => new Response(CHAPTER_HTML),
      },
      {
        match: '/manga/4947/chainsaw-man',
        reply: () => new Response(SERIES_HTML),
      },
    ])
    const provider = new MangaWorldProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.contentFormat).toBe('images')
    expect(provider.languages).toEqual(['it'])

    const hit = await provider.search({
      malId: 116778,
      titles: ['Chainsaw Man'],
    })
    expect(hit).toEqual({
      ref: '/manga/4947/chainsaw-man',
      title: 'Chainsaw Man',
    })

    const chapters = await provider.listChapters(hit!, ['it'])
    expect(chapters).toEqual([
      {
        language: 'it',
        number: '232',
        ref: '/manga/4947/chainsaw-man/read/69c3e79d4d9bea5a8d0ed6b1',
      },
      {
        language: 'it',
        number: '231',
        ref: '/manga/4947/chainsaw-man/read/69b08ee3a8299150c7b9e93b',
      },
    ])

    const pages = await provider.getPages(
      '/manga/4947/chainsaw-man/read/69c3e79d4d9bea5a8d0ed6b1'
    )
    expect(pages).toEqual({
      pages: [
        { url: 'https://cdn.mangaworld.me/chapters/csm/1.png' },
        { url: 'https://cdn.mangaworld.me/chapters/csm/2.png' },
      ],
      headers: { Referer: 'https://www.mangaworld.me/' },
    })
  })

  test('rejects invalid refs and degrades cleanly on error or kill switch', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 503 }) },
    ])
    const provider = new MangaWorldProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('/bad/ref')).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '/manga/1/x', title: 'X' }, ['en'])
    ).toEqual([])
    expect(await provider.search({ malId: 1, titles: ['X'] })).toBeUndefined()
    expect(
      new MangaWorldProvider({ enabled: false, store: createMemoryStore() })
        .languages
    ).toEqual([])
  })
})
