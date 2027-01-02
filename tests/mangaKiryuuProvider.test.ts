import { describe, expect, test } from 'bun:test'
import {
  KIRYUU_ID,
  KiryuuProvider,
} from '../src/libs/manga-providers/kiryuu-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_JSON = [
  { slug: 'one-piece-academy', title: { rendered: 'One Piece Academy' } },
  { slug: 'one-piece', title: { rendered: 'One Piece' } },
]

const SERIES_HTML = `
<a href="https://v8.kiryuu.to/manga/one-piece/chapter-1.147848/">Ch 1</a>
<a href="https://v8.kiryuu.to/manga/one-piece/chapter-2/">Ch 2</a>
<a href="https://v8.kiryuu.to/manga/other/chapter-3/">Other</a>
`

const CHAPTER_HTML = `
<script>ts_reader.run({"sources":[{"images":["https://v8.kiryuu.to/wp-content/uploads/01.webp","https://v8.kiryuu.to/wp-content/uploads/02.webp"]}]});</script>
`

describe('KiryuuProvider', () => {
  test('serves id images, searches wp-json, parses chapters with numeric suffixes and extracts reader images', async () => {
    const { fetchImpl } = createMockFetch([
      {
        match: '/wp-json/wp/v2/manga?search=',
        reply: () => Response.json(SEARCH_JSON),
      },
      {
        match: '/manga/one-piece/chapter-1.147848/',
        reply: () => new Response(CHAPTER_HTML),
      },
      {
        match: '/manga/one-piece/',
        reply: () => new Response(SERIES_HTML),
      },
    ])

    const provider = new KiryuuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.id).toBe(KIRYUU_ID)
    expect(provider.contentFormat).toBe('images')
    expect(provider.languages).toEqual(['id'])

    const hit = await provider.search({
      malId: 13,
      type: 'manga',
      titles: ['One Piece'],
    })
    expect(hit).toEqual({ ref: 'one-piece', title: 'One Piece' })

    const chapters = await provider.listChapters(hit!, ['id'])
    expect(chapters).toEqual([
      { language: 'id', number: '1', ref: 'one-piece:chapter-1.147848' },
      { language: 'id', number: '2', ref: 'one-piece:chapter-2' },
    ])

    const pages = await provider.getPages('one-piece:chapter-1.147848')
    expect(pages).toEqual({
      pages: [
        { url: 'https://v8.kiryuu.to/wp-content/uploads/01.webp' },
        { url: 'https://v8.kiryuu.to/wp-content/uploads/02.webp' },
      ],
      headers: { Referer: 'https://v8.kiryuu.to/' },
    })
  })

  test('rejects invalid refs, non-id languages and degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new KiryuuProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['Test'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '../bad', title: 'Bad' }, ['id'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: 'one-piece', title: 'OP' }, ['en'])
    ).toEqual([])
    expect(await provider.getPages('bad-ref')).toBeUndefined()
  })
})
