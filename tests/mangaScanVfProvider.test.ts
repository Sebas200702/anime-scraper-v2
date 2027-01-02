import { describe, expect, test } from 'bun:test'
import { createMemoryStore } from '../src/libs/manga-providers/kv-store.js'
import { ScanVfProvider } from '../src/libs/manga-providers/scanvf-provider.js'
import { createMockFetch } from './fixtures/manga-shared/mock-fetch.js'

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
  })

const htmlResponse = (body: string) =>
  new Response(body, { headers: { 'content-type': 'text/html' } })

const SEARCH_FIXTURE = {
  suggestions: [
    { value: 'One Piece', data: 'one_piece' },
    { value: 'One Punch Man', data: 'one-punch-man' },
  ],
}

const SERIES_HTML = `
  <a href="https://www.scan-vf.net/one_piece/chapitre-1203">One Piece 1203</a>
  <a href="https://www.scan-vf.net/one_piece/chapitre-1202">One Piece 1202</a>
  <a href="https://www.scan-vf.net/other/chapitre-99">Other 99</a>
`

const CHAPTER_HTML = `
  <img data-src="https://www.scan-vf.net/uploads/manga/one_piece/chapters/chapitre-1203/01.webp" />
  <img data-src="https://www.scan-vf.net/uploads/manga/one_piece/chapters/chapitre-1203/02.webp" />
  <img data-src="https://www.scan-vf.net/uploads/manga/one_piece/chapters/chapitre-1203/01.webp" />
`

describe('ScanVfProvider', () => {
  test('serves fr only, searches JSON, lists chapters and parses reader pages', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/search?', reply: () => jsonResponse(SEARCH_FIXTURE) },
      { match: '/one_piece/chapitre-1203', reply: () => htmlResponse(CHAPTER_HTML) },
      { match: '/one_piece', reply: () => htmlResponse(SERIES_HTML) },
    ])
    const provider = new ScanVfProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })

    expect(provider.languages).toEqual(['fr'])
    const hit = await provider.search({
      malId: 13,
      titles: ['ワンピース', 'One Piece'],
    })
    expect(hit).toEqual({ ref: 'one_piece', title: 'One Piece' })

    const chapters = await provider.listChapters(
      { ref: 'one_piece', title: 'One Piece' },
      ['fr']
    )
    expect(chapters).toEqual([
      { language: 'fr', number: '1203', ref: 'one_piece/chapitre-1203' },
      { language: 'fr', number: '1202', ref: 'one_piece/chapitre-1202' },
    ])

    const pages = await provider.getPages('one_piece/chapitre-1203')
    expect(pages).toEqual({
      pages: [
        {
          url: 'https://www.scan-vf.net/uploads/manga/one_piece/chapters/chapitre-1203/01.webp',
        },
        {
          url: 'https://www.scan-vf.net/uploads/manga/one_piece/chapters/chapitre-1203/02.webp',
        },
      ],
      headers: { Referer: 'https://www.scan-vf.net/' },
    })
  })

  test('rejects invalid refs and degrades cleanly on failure or kill switch', async () => {
    const { fetchImpl } = createMockFetch([
      { match: '/', reply: () => new Response('err', { status: 503 }) },
    ])
    const provider = new ScanVfProvider({
      fetchImpl,
      store: createMemoryStore(),
      intervalMs: 0,
    })
    expect(await provider.getPages('../etc/passwd')).toBeUndefined()
    expect(
      await provider.listChapters({ ref: 'one_piece', title: 'OP' }, ['en'])
    ).toEqual([])
    expect(
      await provider.search({ malId: 13, titles: ['One Piece'] })
    ).toBeUndefined()

    const disabled = new ScanVfProvider({
      enabled: false,
      store: createMemoryStore(),
    })
    expect(disabled.languages).toEqual([])
  })
})
