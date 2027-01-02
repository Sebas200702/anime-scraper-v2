import { describe, expect, test } from 'bun:test'
import {
  FAREEQX_ID,
  FareeqXProvider,
} from '../src/libs/manga-providers/fareeqx-provider.js'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const SEARCH_HTML = `
<a href="https://fareeqx.com/series/SL" class="flex">
  <img src="https://cdn.fareeqx.com/images/manga/thumbnail_1.png" alt="Solo Leveling" />
  <h4> Solo Leveling </h4>
</a>
`

const SERIES_HTML = `
<a href="https://fareeqx.com/series/SL/1">Ch 1</a>
<a href="https://fareeqx.com/series/SL/2.5">Ch 2.5</a>
<a href="https://fareeqx.com/series/OTHER/3">Other</a>
`

const CHAPTER_HTML = `
<div>
  <img src="https://cdn.fareeqx.com/assets/logo.png" />
  <img data-src="https://i.postimg.cc/a/001.webp" />
  <img src="https://i.postimg.cc/a/002.jpg" />
  <img src="https://i.postimg.cc/a/001.webp" />
</div>
`

describe('FareeqXProvider', () => {
  test('serves ar images, searches ajax/search, lists chapters and extracts unscrambled pages', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/ajax/search?keyword=', reply: () => new Response(SEARCH_HTML) },
      { match: '/series/SL/1', reply: () => new Response(CHAPTER_HTML) },
      { match: '/series/SL', reply: () => new Response(SERIES_HTML) },
    ])

    const provider = new FareeqXProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(provider.id).toBe(FAREEQX_ID)
    expect(provider.contentFormat).toBe('images')
    expect(provider.languages).toEqual(['ar'])

    const hit = await provider.search({
      malId: 121496,
      type: 'manhwa',
      titles: ['Solo Leveling'],
    })
    expect(hit).toEqual({ ref: 'SL', title: 'Solo Leveling' })

    const chapters = await provider.listChapters(hit!, ['ar'])
    expect(chapters).toEqual([
      { language: 'ar', number: '1', ref: 'SL:1' },
      { language: 'ar', number: '2.5', ref: 'SL:2.5' },
    ])

    const pages = await provider.getPages('SL:1')
    expect(pages).toEqual({
      pages: [
        { url: 'https://i.postimg.cc/a/001.webp' },
        { url: 'https://i.postimg.cc/a/002.jpg' },
      ],
      headers: { Referer: 'https://fareeqx.com/' },
    })
  })

  test('rejects invalid refs, non-ar languages and degrades cleanly on HTTP 500', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 500 }) },
    ])
    const provider = new FareeqXProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(
      await provider.search({ malId: 1, titles: ['Test'] })
    ).toBeUndefined()
    expect(
      await provider.listChapters({ ref: '../bad', title: 'Bad' }, ['ar'])
    ).toEqual([])
    expect(
      await provider.listChapters({ ref: 'SL', title: 'SL' }, ['en'])
    ).toEqual([])
    expect(await provider.getPages('SL:abc')).toBeUndefined()
  })
})
