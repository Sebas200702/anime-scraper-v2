import { describe, expect, test } from 'bun:test'
import { KomikuProvider } from '../src/libs/manga-providers/komiku-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
  <div class="bge">
    <div class="bgei"><a href="/manga/one-piece-ace-story/"></a></div>
    <div class="kan"><a href="/manga/one-piece-ace-story/"><h3>One Piece: Ace Story</h3></a></div>
  </div>
`

const SERIES_HTML = `
  <a href="/one-piece-ace-story-chapter-1">Mulai Baca One Piece: Ace Story</a>
  <a href="/one-piece-ace-story-chapter-4"><span>Chapter 4</span> 04/12/2021</a>
  <a href="/one-piece-ace-story-chapter-1"><span>Chapter 1</span> 17/09/2020</a>
`

const CHAPTER_HTML = `
  <img src="https://image.komiku.to/logo.webp" alt="Logo Komiku" />
  <img src="https://img.mangaku.top/wp-content/uploads/2289487-1.jpg" alt="Komik One Piece: Ace Story Chapter 1 gambar 1" />
  <img src="https://img.mangaku.top/wp-content/uploads/2289487-2.jpg" alt="Komik One Piece: Ace Story Chapter 1 gambar 2" />
`

describe('KomikuProvider', () => {
  test('serves id images, searches api.komiku.org, lists chapters and extracts reader images', async () => {
    const { fetchImpl } = createMockFetch([
      { match: 'api.komiku.org/', reply: () => new Response(SEARCH_HTML) },
      {
        match: '/manga/one-piece-ace-story/',
        reply: () => new Response(SERIES_HTML),
      },
      {
        match: '/one-piece-ace-story-chapter-1',
        reply: () => new Response(CHAPTER_HTML),
      },
    ])
    const provider = new KomikuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.contentFormat).toBe('images')
    expect(provider.languages).toEqual(['id'])

    const hit = await provider.search({
      malId: 1,
      titles: ['One Piece: Ace Story'],
    })
    expect(hit).toEqual({
      ref: '/manga/one-piece-ace-story/',
      title: 'One Piece: Ace Story',
    })

    const chapters = await provider.listChapters(hit!, ['id'])
    expect(chapters).toEqual([
      { language: 'id', number: '4', ref: '/one-piece-ace-story-chapter-4' },
      { language: 'id', number: '1', ref: '/one-piece-ace-story-chapter-1' },
    ])

    const pages = await provider.getPages('/one-piece-ace-story-chapter-1')
    expect(pages).toEqual({
      pages: [
        { url: 'https://img.mangaku.top/wp-content/uploads/2289487-1.jpg' },
        { url: 'https://img.mangaku.top/wp-content/uploads/2289487-2.jpg' },
      ],
      headers: { Referer: 'https://komiku.org/' },
    })
  })

  test('rejects invalid refs and degrades cleanly on error or kill switch', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new KomikuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('/bad')).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '/manga/x/', title: 'X' }, ['en'])
    ).toEqual([])
    expect(await provider.search({ malId: 1, titles: ['X'] })).toBeUndefined()
    expect(
      new KomikuProvider({ enabled: false, store: createMemoryStore() })
        .languages
    ).toEqual([])
  })
})
